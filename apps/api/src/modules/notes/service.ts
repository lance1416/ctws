import {
  type CreateNoteBody,
  EARLIER_DAYS,
  NOTE_EXISTS,
  type PutDayNoteBody,
  type NoteAnchor,
  type NoteId,
  noteId,
  type UpdateNoteBody,
  type WorkspaceId,
} from '@ctws/contracts'
import { and, asc, between, desc, eq, gte, lt, sql } from 'drizzle-orm'
import type { Db, Queryable, Tx } from '../../platform/db/client'
import { lockFor } from '../../platform/db/locks'
import { addDays, dayNoteTitle, openItems, tickItem, type OpenItem } from '@ctws/core'
import { newId } from '../../platform/db/ids'
import { isUniqueViolation } from '../../platform/db/sql'
import { editedAt } from '../../platform/db/time'
import { DomainError, NotFound } from '../../platform/errors'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { instantOf } from '../../platform/zone'
import { eventLog, events } from '../../shell/events'
import { bury, getTombstone } from '../../shell/tombstones'
import type { LinkRegistry } from '../../shell/links'
import { syncMentions } from '../../shell/relations'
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

/** The note a create with this id made, if it is still there. */
export async function madeNote(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: NoteId,
): Promise<Note | null> {
  const [row] = await q
    .select()
    .from(notes)
    .where(within(scoped(notes, workspaceId), eq(notes.id, id)))
  return row ?? null
}

/** The id a create names is taken by something its account cannot see. */
class NoteIdTaken extends DomainError {
  constructor() {
    super('conflict', { detail: 'That id is taken' })
  }
}

/**
 * A meeting occurrence and a day have one note, and this one was made elsewhere. Its words are not
 * a first write's to replace, so they are given back for the page to join its own to.
 */
export class NoteExists extends DomainError {
  constructor(there: Note) {
    const { id, title, body, updatedAt } = there
    super('conflict', {
      type: NOTE_EXISTS,
      title: there.day ? 'This day already has a note' : 'This meeting date already has a note',
      members: { note: { id, title, body, updatedAt: updatedAt.toISOString() } },
    })
  }
}

/** A first write of a place that has one note, and whether its page will be there for a refusal. */
type FirstWrite = { id?: NoteId | undefined; title?: string | null | undefined; body: string }

/** Without the line ends after the last words, and with one kind of them. */
const trimmed = (text: string) => text.replace(/\r\n?/g, '\n').replace(/\n+$/, '')

/** Whether `words` are the last lines of `text`, whole. */
const endsWith = (text: string, words: string) => text === words || text.endsWith(`\n${words}`)

/** The words this create's id added to the note before, or null. */
async function addedBy(tx: Tx, ctx: Actor, note: NoteId, create: NoteId): Promise<string | null> {
  const [last] = await tx
    .select({ words: sql<string>`${events.payload} ->> 'words'` })
    .from(events)
    .where(
      within(
        scoped(events, ctx.workspaceId),
        and(
          eq(events.objectType, 'note'),
          eq(events.objectId, note),
          eq(events.type, 'joined'),
          sql`${events.payload} ->> 'create' = ${create}`,
        ),
      ),
    )
    .orderBy(desc(events.occurredAt), desc(events.id))
    .limit(1)
  return last?.words ?? null
}

/**
 * `theirs` with `words` under it, a blank line between; where they took the place of `was`, its
 * end still. Null when there is nothing to change.
 */
function under(theirs: string, words: string, was: string | null): string | null {
  const [body, mine, before] = [trimmed(theirs), trimmed(words), was === null ? '' : trimmed(was)]
  // Added once already, whatever has been written on the note since.
  if (was !== null && mine === before) return null
  const replaced = before !== '' && endsWith(body, before)
  if (!replaced && (mine.trim() === '' || endsWith(body, mine))) return null
  const head = replaced ? trimmed(body.slice(0, -before.length)) : body
  if (mine.trim() === '') return head
  return head === '' ? words : `${head}\n\n${words}`
}

/**
 * A first write meets the note its place already has. It is refused with that note, unless its
 * page is leaving and could not join the two: then its words are added under that note here. They
 * are added once, and a later write of the same id takes their place.
 */
async function meet(
  registry: LinkRegistry,
  tx: Tx,
  ctx: Actor,
  there: Note,
  write: FirstWrite,
  leaving: boolean,
): Promise<Note> {
  const was = write.id ? await addedBy(tx, ctx, there.id, write.id) : null
  if (was === null && !leaving) throw new NoteExists(there)
  const body = under(there.body, write.body, was)
  const title = there.title === null && write.title ? write.title : undefined
  if (body === null && title === undefined) return there
  if (write.id && body !== null) {
    await eventLog(tx, ctx).append(subject(there.id), 'joined', {
      create: write.id,
      words: write.body,
    })
  }
  return editNote(registry, tx, ctx, there.id, {
    ...(body === null ? {} : { body }),
    ...(title === undefined ? {} : { title }),
  })
}

/**
 * Writes a new note. `existing` says it was there already: the note of the create's id, from the
 * same create sent before, which takes these words, or the one a meeting occurrence has, which
 * `meet` settles. A create whose note has been deleted since does not make it again.
 */
export async function createNote(
  registry: LinkRegistry,
  db: Db,
  ctx: Actor,
  body: CreateNoteBody,
  leaving = false,
): Promise<{ note: Note; existing: boolean }> {
  return db.transaction(async (tx) => {
    if (body.id) {
      await lockFor(tx, NOTE_MADE_LOCK, body.id)
      if (await madeNote(tx, ctx.workspaceId, body.id)) {
        // The same editor's, later: all it says is what the note is to be.
        const note = await editNote(registry, tx, ctx, body.id, {
          body: body.body,
          ...(body.title === undefined ? {} : { title: body.title }),
        })
        return { note, existing: true }
      }
      if (await getTombstone(tx, ctx.workspaceId, subject(body.id))) throw new NotFound('Note')
    }
    const anchored = await anchorColumns(registry, tx, ctx, body.anchor)
    const { anchorId, occurrenceId } = anchored
    if (anchorId !== null && occurrenceId !== null) {
      await lockFor(tx, MEETING_NOTE_LOCK, `${ctx.workspaceId}/${anchorId}/${occurrenceId}`)
      // Held, so what is added goes under its words as they are, not as they were.
      const there = await occurrenceNote(tx, ctx.workspaceId, anchorId, occurrenceId, {
        held: true,
      })
      if (there) {
        const note = await meet(registry, tx, ctx, there, body, leaving)
        return { note, existing: true }
      }
    }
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
    return { note: row!, existing: false }
  })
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
): Promise<Note> {
  return db.transaction((tx) => editNote(registry, tx, ctx, id, patch))
}

/** `updateNote`, inside a caller's transaction. */
async function editNote(
  registry: LinkRegistry,
  tx: Tx,
  ctx: Actor,
  id: NoteId,
  patch: UpdateNoteBody,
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
  if (patch.body !== undefined && patch.body !== row.body) {
    set.body = patch.body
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
export async function deleteNote(db: Db, ctx: Actor, id: NoteId): Promise<void> {
  await db.transaction((tx) => removeNote(tx, ctx, id))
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
 * page that knows of no note for the day: where there is another, `meet` settles it.
 */
export async function putDayNote(
  registry: LinkRegistry,
  db: Db,
  ctx: Actor,
  day: string,
  { body, id }: PutDayNoteBody,
  leaving = false,
): Promise<Note | null> {
  return db.transaction(async (tx) => {
    await lockFor(tx, DAY_NOTE_LOCK, `${ctx.workspaceId}/${day}`)
    // Locked too: it can be written and deleted by its id, without the day's lock.
    const [current] = await tx
      .select()
      .from(notes)
      .where(within(scoped(notes, ctx.workspaceId), eq(notes.day, day)))
      .for('update')
    if (current && id !== undefined && current.id !== id) {
      return meet(registry, tx, ctx, current, { id, body }, leaving)
    }
    if (body.trim() === '') {
      if (current) await removeNote(tx, ctx, current.id)
      return null
    }
    if (current) return editNote(registry, tx, ctx, current.id, { body })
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
    return row!
  })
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
  const [row] = await db
    .select({ body: notes.body })
    .from(notes)
    .where(within(scoped(notes, ctx.workspaceId), eq(notes.id, id)))
  if (!row) throw new NotFound('Note')
  const body = tickItem(row.body, item)
  if (body === null) throw new ItemMovedError()
  return updateNote(registry, db, ctx, id, { body })
}
