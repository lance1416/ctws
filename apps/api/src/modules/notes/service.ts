import {
  type CreateNoteBody,
  EARLIER_DAYS,
  type PutDayNoteBody,
  type NoteAnchor,
  type NoteId,
  noteId,
  type UpdateNoteBody,
  type WrittenFrom,
  type WorkspaceId,
} from '@ctws/contracts'
import { asc, between, desc, eq, gte, lt } from 'drizzle-orm'
import type { Db, Queryable, Tx } from '../../platform/db/client'
import { lockFor } from '../../platform/db/locks'
import {
  addDays,
  dayNoteTitle,
  openItems,
  tickItem,
  type OpenItem,
  carryFrom,
  partIn,
  textBefore,
  withPart,
} from '@ctws/core'
import { newId } from '../../platform/db/ids'
import { isUniqueViolation } from '../../platform/db/sql'
import { editedAt } from '../../platform/db/time'
import { DomainError, NotFound } from '../../platform/errors'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { instantOf } from '../../platform/zone'
import { eventLog } from '../../shell/events'
import { bury, getTombstone } from '../../shell/tombstones'
import type { LinkRegistry } from '../../shell/links'
import { syncMentions } from '../../shell/relations'
import type { FirstWrites, Part } from './firstWrites'
import { folderOf } from './folders'
import { type Note, notes } from './tables'

const subject = (id: NoteId) => ({ type: 'note' as const, id })

/** A note hung on a thing goes where the thing is: no folder, no pin. */
class OnAThing extends DomainError {
  constructor() {
    super('conflict', { detail: 'A note on something goes where that thing is' })
  }
}

/**
 * The columns an anchor becomes, once the thing is known to be one this workspace can see. A note
 * on one occurrence of a meeting takes that occurrence's instant as the day it is about;
 * the meeting's module says which zone the occurrence's local time is in.
 */
async function anchorColumns(
  registry: LinkRegistry,
  tx: Tx,
  ctx: Actor,
  anchor: NoteAnchor | null | undefined,
): Promise<Pick<Note, 'anchorType' | 'anchorId' | 'occurrenceId' | 'heldAt'>> {
  if (!anchor) return { anchorType: null, anchorId: null, occurrenceId: null, heldAt: null }
  const [thing] = await registry
    .of(anchor.type)
    .rows(tx, ctx.workspaceId, { ids: [anchor.id], limit: 1 })
  if (!thing) throw new NotFound('Object')
  const occurrenceId = anchor.occurrenceId ?? null
  const heldAt =
    occurrenceId !== null && thing.type === 'meeting'
      ? instantOf(occurrenceId, thing.timeZone)
      : null
  return { anchorType: anchor.type, anchorId: anchor.id, occurrenceId, heldAt }
}

/** Held by a create with an id of its own, for that id: taken before the occurrence's. */
const NOTE_MADE_LOCK = 7_301_007

/** Held by a first save of a meeting's note, for its workspace, meeting and occurrence. */
const MEETING_NOTE_LOCK = 7_301_006

/**
 * The note of one occurrence of a meeting, if written: the one its page shows, where there are
 * several from before there could be only one.
 */
export async function occurrenceNote(
  q: Queryable,
  workspaceId: WorkspaceId,
  meetingId: string,
  occurrenceId: string,
  { held = false } = {},
): Promise<Note | null> {
  const read = q
    .select()
    .from(notes)
    .where(
      within(
        scoped(notes, workspaceId),
        eq(notes.anchorType, 'meeting'),
        eq(notes.anchorId, meetingId),
        eq(notes.occurrenceId, occurrenceId),
      ),
    )
    .orderBy(desc(notes.updatedAt), desc(notes.id))
    .limit(1)
  const [row] = await (held ? read.for('update') : read)
  return row ?? null
}

/** The note of this id, which a create with that id made, if it is still there. */
export async function madeNote(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: NoteId,
  { held = false } = {},
): Promise<Note | null> {
  const read = q
    .select()
    .from(notes)
    .where(within(scoped(notes, workspaceId), eq(notes.id, id)))
  const [row] = await (held ? read.for('update') : read)
  return row ?? null
}

/** The id a create names is taken by something its account cannot see. */
class NoteIdTaken extends DomainError {
  constructor() {
    super('conflict', { detail: 'That id is taken' })
  }
}

/** What a page sends until it knows of its note: all its words, under one id each time. */
type FirstWrite = {
  id?: NoteId | undefined
  title?: string | null | undefined
  body: string
  /** With it, what it sent with no answer: it may have put any of those there. */
  from?: WrittenFrom | undefined
}

/**
 * What this first write's page last put in `there`: as remembered, or, of a note it made that
 * none has written on since, all of it, or as the texts it sent tell (`partIn`).
 */
function partOf(
  firsts: FirstWrites,
  ctx: Actor,
  there: Note,
  { id, body, from = [] }: FirstWrite & { id: NoteId },
): Part | null {
  const kept = firsts.get(ctx.workspaceId, there.id, id)
  if (kept) return kept
  const made = there.id === id
  const isUntouched = there.updatedAt.getTime() === there.createdAt.getTime()
  if (made && isUntouched) return { words: there.body, title: there.title, made }
  const sent = from.map((f) => textBefore(body, f))
  const words = partIn(there.body, sent, body, made)
  if (words === null) return null
  // A name is only known to be this page's where all the words still are.
  return { words, title: made && words === there.body ? there.title : null, made }
}

/** The note as a first write left it, and what is to be remembered of that write once committed. */
type Met = { note: Note; part: Part | null }

/*
 * No save writes over words its page has not seen:
 * - a later save says what it was written from, and only what it changed since is changed
 *   (`carryFrom`);
 * - a first write, which has seen nothing, replaces only what it put there itself, and else adds
 *   its words under what is there, once (`meet`);
 * - a save that its editor has since replaced, or sent already, is not written (`saveOrder`).
 */

/** A first write meets the note there is: one it made itself, its answer lost, or another's. */
async function meet(
  registry: LinkRegistry,
  tx: Tx,
  ctx: Actor,
  firsts: FirstWrites,
  there: Note,
  write: FirstWrite,
): Promise<Met> {
  const part = write.id ? partOf(firsts, ctx, there, { ...write, id: write.id }) : null
  const body = withPart(there.body, write.body, part)
  const named = write.title ?? null
  // A name given elsewhere since is not this write's to change.
  const isNamed = write.title !== undefined && named !== (part?.title ?? null)
  const title = isNamed && there.title === (part?.title ?? null) ? named : undefined
  if (body === null && title === undefined) return { note: there, part: null }
  const note = await editNote(registry, tx, ctx, there.id, {
    ...(body === null ? {} : { body }),
    ...(title === undefined ? {} : { title }),
  })
  return { note, part: { words: write.body, title: named, made: part?.made ?? false } }
}

/**
 * Writes a new note. `existing` says it was there already: the note of the create's id, from the
 * same create sent before, or the one a meeting occurrence has; `meet` puts these words in it. A
 * create whose note has been deleted since does not make it again, nor does one that is blank by
 * now make any.
 */
export async function createNote(
  registry: LinkRegistry,
  db: Db,
  ctx: Actor,
  firsts: FirstWrites,
  body: CreateNoteBody,
): Promise<{ note: Note; existing: boolean }> {
  const done = await db.transaction(async (tx): Promise<Met & { existing: boolean }> => {
    if (body.id) {
      await lockFor(tx, NOTE_MADE_LOCK, body.id)
      const made = await madeNote(tx, ctx.workspaceId, body.id, { held: true })
      if (made) return { ...(await meet(registry, tx, ctx, firsts, made, body)), existing: true }
      if (await getTombstone(tx, ctx.workspaceId, subject(body.id))) throw new NotFound('Note')
    }
    const anchored = await anchorColumns(registry, tx, ctx, body.anchor)
    const { anchorId, occurrenceId } = anchored
    // A create with no id is from a page of before the one note: given another's, it would save
    // over words it was never shown, so it gets a note of its own.
    if (body.id && anchorId !== null && occurrenceId !== null) {
      await lockFor(tx, MEETING_NOTE_LOCK, `${ctx.workspaceId}/${anchorId}/${occurrenceId}`)
      // Held, so what is added goes under its words as they are, not as they were.
      const there = await occurrenceNote(tx, ctx.workspaceId, anchorId, occurrenceId, {
        held: true,
      })
      if (there) return { ...(await meet(registry, tx, ctx, firsts, there, body)), existing: true }
    }
    if (body.id && body.body.trim() === '' && !body.title) throw new NotFound('Note')
    // Made in a folder, from the folder's own New note: a note on a thing has none.
    const folderId = body.folderId ?? null
    if (folderId !== null) {
      if (body.anchor) throw new OnAThing()
      await folderOf(tx, ctx.workspaceId, folderId)
    }
    const [row] = await tx
      .insert(notes)
      .values({
        id: body.id ?? newId(noteId),
        workspaceId: ctx.workspaceId,
        title: body.title ?? null,
        body: body.body,
        ...anchored,
        folderId,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      })
      .returning()
      .catch((error: unknown) => {
        throw isUniqueViolation(error) ? new NoteIdTaken() : error
      })
    await eventLog(tx, ctx).append(subject(row!.id), 'created', {
      to: { title: row!.title, anchor: body.anchor ?? null },
    })
    await syncMentions(tx, ctx, subject(row!.id), 'body', row!.body)
    const part = { words: body.body, title: body.title ?? null, made: true }
    return { note: row!, part, existing: false }
  })
  // Only once committed: remembered too soon, a failed write would not be made again.
  if (body.id && done.part) firsts.put(ctx.workspaceId, done.note.id, body.id, done.part)
  return { note: done.note, existing: done.existing }
}

/**
 * Patches a note. The body is autosaved, so a body change is logged once as `edited` with no old
 * value rather than as a diff per keystroke; a title or anchor change is logged with both values.
 */
export async function updateNote(
  registry: LinkRegistry,
  db: Db,
  ctx: Actor,
  id: NoteId,
  patch: UpdateNoteBody,
  last?: number,
): Promise<Note> {
  return db.transaction((tx) => editNote(registry, tx, ctx, id, patch, last))
}

/** `updateNote`, inside a caller's transaction. */
async function editNote(
  registry: LinkRegistry,
  tx: Tx,
  ctx: Actor,
  id: NoteId,
  patch: UpdateNoteBody,
  last?: number,
): Promise<Note> {
  const [row] = await tx
    .select()
    .from(notes)
    .where(within(scoped(notes, ctx.workspaceId), eq(notes.id, id)))
    .for('update')
  if (!row) throw new NotFound('Note')
  const log = eventLog(tx, ctx)
  const set: Partial<Note> = {}
  if (patch.title !== undefined && patch.title !== row.title) {
    set.title = patch.title
    await log.append(subject(id), 'field_changed', {
      field: 'title',
      from: row.title,
      to: patch.title,
    })
  }
  if (patch.anchor !== undefined) {
    const next = await anchorColumns(registry, tx, ctx, patch.anchor)
    if (
      next.anchorType !== row.anchorType ||
      next.anchorId !== row.anchorId ||
      next.occurrenceId !== row.occurrenceId
    ) {
      Object.assign(set, next)
      await log.append(subject(id), 'field_changed', {
        field: 'anchor',
        from: row.anchorType ? { type: row.anchorType, id: row.anchorId } : null,
        to: patch.anchor,
      })
    }
  }
  const body =
    patch.body === undefined ? undefined : carryFrom(row.body, patch.body, patch.from, last)
  if (body !== undefined && body !== row.body) {
    set.body = body
    await log.append(subject(id), 'edited', {})
  }
  // Where it is kept, not what it says: no edit, so its edited time stays.
  const shelf: Partial<Note> = {}
  const anchored = ('anchorType' in set ? set.anchorType : row.anchorType) !== null
  if (patch.folderId !== undefined && patch.folderId !== row.folderId) {
    if (patch.folderId !== null) {
      if (anchored) throw new OnAThing()
      await folderOf(tx, ctx.workspaceId, patch.folderId)
    }
    shelf.folderId = patch.folderId
  }
  if (patch.pinned !== undefined && patch.pinned !== (row.pinnedAt !== null)) {
    if (patch.pinned && anchored) throw new OnAThing()
    shelf.pinnedAt = patch.pinned ? ctx.now : null
  }
  // Hung on a thing now: it leaves its folder and its pin.
  if (anchored && row.anchorType === null) Object.assign(shelf, { folderId: null, pinnedAt: null })
  if (Object.keys(set).length === 0 && Object.keys(shelf).length === 0) return row
  const [updated] = await tx
    .update(notes)
    .set({
      ...shelf,
      ...set,
      ...(Object.keys(set).length > 0 ? { updatedAt: editedAt(ctx.now, notes.updatedAt) } : {}),
    })
    .where(eq(notes.id, id))
    .returning()
  if (set.body !== undefined) await syncMentions(tx, ctx, subject(id), 'body', set.body)
  return updated!
}

/** Deletes a note for good: a tombstone that says what it hung on, and the row goes. */
export async function deleteNote(
  db: Db,
  ctx: Actor,
  firsts: FirstWrites,
  id: NoteId,
): Promise<void> {
  await db.transaction((tx) => removeNote(tx, ctx, id))
  firsts.forget(ctx.workspaceId, id)
}

/** `deleteNote`, inside a caller's transaction. */
async function removeNote(tx: Tx, ctx: Actor, id: NoteId): Promise<void> {
  const [current] = await tx
    .select()
    .from(notes)
    .where(within(scoped(notes, ctx.workspaceId), eq(notes.id, id)))
    .for('update')
  if (!current) throw new NotFound('Note')
  await bury(tx, ctx, [
    {
      type: 'note',
      id,
      // A day's note is its date's, with the year: what is left of it is read in later years too.
      title: current.day
        ? dayNoteTitle(current.day, '')
        : (current.title ?? current.body.split('\n')[0]!.slice(0, 80)),
      place: { parentType: current.anchorType, parentId: current.anchorId },
    },
  ])
  await tx.delete(notes).where(eq(notes.id, id))
}

/** A day's note, if one was written. */
export async function dayNote(q: Queryable, workspaceId: WorkspaceId, day: string) {
  const [row] = await q
    .select()
    .from(notes)
    .where(within(scoped(notes, workspaceId), eq(notes.day, day)))
  return row ?? null
}

/**
 * Held by a write of a day's note, for its workspace and day: whether there is one yet is read
 * before it is written, and there may be none to lock.
 */
const DAY_NOTE_LOCK = 7_301_005

/**
 * Writes a day's note: the first words make it, later ones change it, and emptying it takes it
 * away, so a wrap-up left blank leaves no note behind. A write that names an `id` comes from a
 * page that knows of no note for the day: `meet` puts its words in the one there is.
 */
export async function putDayNote(
  registry: LinkRegistry,
  db: Db,
  ctx: Actor,
  firsts: FirstWrites,
  day: string,
  { body: sent, id, from }: PutDayNoteBody,
  last?: number,
): Promise<Note | null> {
  type Done = { note: Note | null; part?: Part; taken?: NoteId }
  const done = await db.transaction(async (tx): Promise<Done> => {
    await lockFor(tx, DAY_NOTE_LOCK, `${ctx.workspaceId}/${day}`)
    // Locked too: it can be written and deleted by its id, without the day's lock.
    const [current] = await tx
      .select()
      .from(notes)
      .where(within(scoped(notes, ctx.workspaceId), eq(notes.day, day)))
      .for('update')
    if (current && id !== undefined) {
      const met = await meet(registry, tx, ctx, firsts, current, { id, body: sent, from })
      if (met.note.body.trim() !== '')
        return { note: met.note, ...(met.part && { part: met.part }) }
      await removeNote(tx, ctx, current.id)
      return { note: null, taken: current.id }
    }
    const body = current ? carryFrom(current.body, sent, from, last) : sent
    if (body.trim() === '') {
      if (current) await removeNote(tx, ctx, current.id)
      return { note: null, ...(current && { taken: current.id }) }
    }
    if (current) return { note: await editNote(registry, tx, ctx, current.id, { body }) }
    // Emptied since, it is another note: the id of the one that went is not used again.
    const named = id !== undefined && !(await getTombstone(tx, ctx.workspaceId, subject(id)))
    const [row] = await tx
      .insert(notes)
      .values({
        id: named ? id : newId(noteId),
        workspaceId: ctx.workspaceId,
        title: null,
        body,
        day,
        createdAt: ctx.now,
        updatedAt: ctx.now,
      })
      .returning()
      .catch((error: unknown) => {
        throw isUniqueViolation(error) ? new NoteIdTaken() : error
      })
    await eventLog(tx, ctx).append(subject(row!.id), 'created', { to: { title: null, day } })
    await syncMentions(tx, ctx, subject(row!.id), 'body', body)
    return { note: row!, part: { words: body, title: null, made: true } }
  })
  if (done.taken) firsts.forget(ctx.workspaceId, done.taken)
  if (id && done.note && done.part) firsts.put(ctx.workspaceId, done.note.id, id, done.part)
  return done.note
}

/** The days with a note of their own between two days, both included. */
export async function dayNotesBetween(
  q: Queryable,
  workspaceId: WorkspaceId,
  from: string,
  to: string,
): Promise<Note[]> {
  return q
    .select()
    .from(notes)
    .where(within(scoped(notes, workspaceId), between(notes.day, from, to)))
    .orderBy(asc(notes.day))
}

/** The item to tick is not where it was read, nor anywhere it could only be. */
class ItemMovedError extends DomainError {
  constructor() {
    super('conflict', {
      type: 'urn:ctws:problem:note-item-moved',
      title: 'That item has changed since it was read.',
    })
  }
}

/**
 * What a meeting's earlier occurrences left unticked: the notes on the same series, on an
 * occurrence before this one and no more than 90 days before it, the latest first. An
 * occurrence id is its local start in the series' own zone, so they compare as text.
 */
export async function earlierItems(
  q: Queryable,
  workspaceId: WorkspaceId,
  meetingId: string,
  recurrenceId: string,
) {
  const floor = addDays(recurrenceId.slice(0, 10), -EARLIER_DAYS)
  const rows = await q
    .select()
    .from(notes)
    .where(
      within(
        scoped(notes, workspaceId),
        eq(notes.anchorType, 'meeting'),
        eq(notes.anchorId, meetingId),
        lt(notes.occurrenceId, recurrenceId),
        gte(notes.occurrenceId, floor),
      ),
    )
    .orderBy(desc(notes.occurrenceId), desc(notes.createdAt))
  return rows.flatMap((n) => {
    const items = openItems(n.body)
    return items.length > 0
      ? [{ noteId: n.id, recurrenceId: n.occurrenceId!, heldAt: n.heldAt, items }]
      : []
  })
}

/** Ticks one item of a note, as an edit of its body would; refused when it cannot be found. */
export async function tickNoteItem(
  registry: LinkRegistry,
  db: Db,
  ctx: Actor,
  id: NoteId,
  item: OpenItem,
): Promise<Note> {
  return db.transaction(async (tx) => {
    // Held, so that the tick goes in the words as they are when it is written.
    const row = await madeNote(tx, ctx.workspaceId, id, { held: true })
    if (!row) throw new NotFound('Note')
    const body = tickItem(row.body, item)
    if (body === null) throw new ItemMovedError()
    return editNote(registry, tx, ctx, id, { body })
  })
}
