import { randomUUID } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  type changedSeries,
  type CreateMeetingBody,
  type DeletedResponse,
  type LostBody,
  type LostResponse,
  type SuccessorBody,
  type UpdateOccurrenceBody,
  type UpdateSeriesBody,
  type PersonId,
  type ProjectId,
  type MeetingId,
  meetingId,
} from '@ctws/contracts'
import { lockDeletions } from '../../platform/db/locks'
import { newId } from '../../platform/db/ids'
import { eq, sql } from 'drizzle-orm'
import type { Db, Queryable, Tx } from '../../platform/db/client'
import { replaceRows } from '../../platform/db/replace'
import { type Actor, type Reader, scoped, within } from '../../platform/db/scope'
import { eventLog } from '../../shell/events'
import { madeBefore } from '../../shell/made'
import { assertStill, inTheLog, isOfField, replacedBy } from '../../shell/members'
import { assertProjectsVisible } from '../../shell/projects'
import { assertPeopleVisible } from '../people'
import { recomputeBounds } from './bounds'
import { AlreadyHeldError, BadRuleError, OnceOnlyError } from './errors'
import { instantOf, type LocalTime } from '../../platform/zone'
import { rowsOf } from '../../platform/db/raw'
import { z } from 'zod'
import {
  assertItsOwn,
  carryMembers,
  type Chosen,
  chosenOf,
  inOrder,
  putMembers,
  withoutLeft,
} from './members'
import { endedBefore, keysMade, ruleProblem, type Series, seriesBounds } from './occurrences'
import { nextPartFrom, partsOf } from './parts'
import { asItWas, isKept, wholeAsItIs, wholeAsItWas } from './rejoin'
import { remove } from './removal'
import { type Edited, keptBefore, type Plan, plan, rekey } from './rekey'
import {
  assertOccurs,
  expand,
  getOccurrence,
  getMeeting,
  lockMeeting,
  occurrenceIn,
  type OccurrenceRow,
  type SeriesRow,
} from './queries'
import { meetingAttendees, meetingExceptions, meetings } from './tables'

const subject = (id: MeetingId) => ({ type: 'meeting' as const, id })

const heldNote = z.object({ id: z.string(), occurrenceId: z.string() })

type Fields = Omit<UpdateSeriesBody, 'attendeeIds' | 'members' | 'projectId' | 'at' | 'ifStill'>

/** Which occurrences an edit or a cancel reaches. */
type Scope = 'one' | 'following' | 'all'

type Edit = {
  tx: Tx
  ctx: Actor
  series: SeriesRow
  fields: Fields
  recurrenceId: LocalTime | undefined
  /** The meeting that was on the screen: the time sent is its own, not the series' start. */
  at?: LocalTime | undefined
  attendeeIds: PersonId[] | undefined
  members: Chosen | undefined
  projectId: ProjectId | null | undefined
  /** Where the next part of the series takes over; null for the last part. */
  stop: LocalTime | null
}

type Cancel = {
  tx: Tx
  ctx: Actor
  series: SeriesRow
  recurrenceId: LocalTime | undefined
  /** How many of those to go are known to have begun. */
  held?: number | undefined
}

/** Who is in the room, as a set. */
const putAttendees = (
  q: Tx,
  { id, attendeeIds }: { id: MeetingId; attendeeIds: readonly PersonId[] },
) =>
  replaceRows(
    q,
    meetingAttendees,
    eq(meetingAttendees.meetingId, id),
    [...new Set(attendeeIds)].map((personId) => ({ meetingId: id, personId })),
  )

/** What one series says of who was deleted since, said of another too. */
const copyDeletedAttendees = (tx: Tx, from: MeetingId, to: MeetingId) =>
  tx.execute(sql`
    insert into meeting_deleted_attendees (meeting_id, person_id)
    select ${to}::uuid, person_id from meeting_deleted_attendees where meeting_id = ${from}
    on conflict do nothing`)

const touch = (q: Queryable, { workspaceId, by, now }: Actor, id: MeetingId) =>
  q
    .update(meetings)
    .set({ changedById: by, updatedAt: now })
    .where(within(scoped(meetings, workspaceId), eq(meetings.id, id)))

/** A new series' own columns, its span with them: it has no exceptions yet. */
const newSeries = <S extends Series>(series: S) => ({ ...series, ...seriesBounds(series, []) })

/** The expander decides whether a rule is usable, so a stored rule always happens. */
function assertRule(rule: string | null | undefined, startsLocal: LocalTime): void {
  const wrong = rule ? ruleProblem(rule, startsLocal) : null
  if (wrong) throw new BadRuleError(wrong)
}

/** A rule or a date that changed must fit; a time alone moves no date, whatever the rule. */
function assertFits(series: SeriesRow, next: Series, sent: string | null | undefined): void {
  if (sent !== undefined || next.startsLocal.slice(0, 10) !== series.startsLocal.slice(0, 10)) {
    assertRule(next.rrule, next.startsLocal)
  }
}

/** The name the edited meeting has now, or the series' first where its date is gone. */
const nowNamed = (next: Series, key: LocalTime | null): LocalTime =>
  key && keysMade(next, [key]).has(key) ? key : next.startsLocal

/** The meeting that was edited, when a new time was typed for it. */
function editedOf(series: SeriesRow, at: LocalTime, to: LocalTime | undefined): Edited | null {
  if (to === undefined) return null
  const own = series.exceptions.find((e) => e.recurrenceId === at)?.startsLocal
  return { at, shown: own ?? at, to }
}

type Change = {
  tx: Tx
  series: SeriesRow
  /** The series as it will be, and its id: `series`' own, or that of the one taking over. */
  next: Series
  nextId: MeetingId
  moved: Plan['moved']
  /** Which dates the change reaches: every one from here, or all of them. */
  from: LocalTime | null
  /** The meeting on the screen, and what was typed for it. */
  typed?: { at: LocalTime; fields: Pick<Fields, 'startsLocal' | 'durationMinutes'> } | undefined
}

/** What the dates a change reaches have of their own; the meeting on the screen, what was typed. */
const exceptionsReached = ({ series, from, typed }: Pick<Change, 'series' | 'from' | 'typed'>) =>
  series.exceptions
    .filter((e) => from === null || e.recurrenceId >= from)
    .map((e) => {
      if (e.recurrenceId !== typed?.at || e.cancelled) return e
      const { startsLocal, durationMinutes } = typed.fields
      return {
        ...e,
        ...(startsLocal !== undefined && { startsLocal: null }),
        ...(durationMinutes !== undefined && { durationMinutes: null }),
      }
    })

/**
 * Takes the moves, cancellations and notes of a series' dates to the names those dates have now.
 * The meeting on the screen is left with what was typed for it. Answers how many moves and
 * cancellations had no date to go to.
 */
async function carryOver({
  tx,
  series,
  next,
  nextId,
  moved,
  from,
  typed,
}: Change): Promise<number> {
  const exceptions = exceptionsReached({ series, from, typed })
  const held = await tx.execute(sql`
    select id, occurrence_id as "occurrenceId" from notes
    where anchor_type = 'meeting' and anchor_id = ${series.id} and occurrence_id is not null
    ${from === null ? sql`` : sql`and occurrence_id >= ${from}`}
  `)
  const kept = rekey(series, next, moved, exceptions, rowsOf(held, heldNote))

  // A meeting moved on its own before it was edited keeps the date typed, not the rule's.
  const to = typed?.fields.startsLocal
  const key = typed && moved(typed.at)
  if (to && key && key !== to && keysMade(next, [key]).has(key)) {
    const own = kept.exceptions.find((e) => e.recurrenceId === key)
    if (own) own.startsLocal = to
    else {
      kept.exceptions.push({
        recurrenceId: key,
        cancelled: false,
        startsLocal: to,
        durationMinutes: null,
      })
    }
  }

  // All out, then all in: a move of a week would meet the next week's name on the way.
  await tx.execute(sql`
    delete from meeting_exceptions where meeting_id = ${series.id}
    ${from === null ? sql`` : sql`and recurrence_id >= ${from}`}
  `)
  const rows = kept.exceptions.filter(
    (e) => e.cancelled || e.startsLocal !== null || e.durationMinutes !== null,
  )
  if (rows.length > 0) {
    await tx.insert(meetingExceptions).values(rows.map((e) => ({ ...e, meetingId: nextId })))
  }

  // Not `updated_at`: an open editor compares it, and the words did not change.
  const dated = keysMade(
    next,
    kept.notes.flatMap((n) => n.occurrenceId ?? []),
  )
  for (const n of kept.notes) {
    const day =
      n.occurrenceId && dated.has(n.occurrenceId)
        ? sql`, held_at = ${instantOf(n.occurrenceId, next.timeZone).toISOString()}::timestamptz`
        : sql``
    await tx.execute(sql`
      update notes set anchor_id = ${nextId}, occurrence_id = ${n.occurrenceId}${day}
      where id = ${n.id}
    `)
  }
  return kept.lost.length
}

/**
 * One occurrence: an override of its start or length only. Title, place, guests and project
 * belong to the series.
 */
async function editOne({ tx, ctx, series, fields, recurrenceId }: Edit) {
  assertOccurs(series, recurrenceId!)
  // The body allows nothing else: title, place and guests are the series'. What it leaves out
  // keeps the override it already has.
  const { startsLocal, durationMinutes } = fields
  const moved = {
    ...(startsLocal !== undefined && { startsLocal }),
    ...(durationMinutes !== undefined && { durationMinutes }),
  }
  await tx
    .insert(meetingExceptions)
    .values({ meetingId: series.id, recurrenceId: recurrenceId!, cancelled: false, ...moved })
    .onConflictDoUpdate({
      target: [meetingExceptions.meetingId, meetingExceptions.recurrenceId],
      set: { cancelled: false, ...moved },
    })
  await touch(tx, ctx, series.id)
  return getOccurrence(tx, ctx, series.id, recurrenceId!)
}

/** The series that takes over at `from`, and where each date from there on goes. */
function followingAs(series: SeriesRow, from: LocalTime, fields: Fields, stop: LocalTime | null) {
  const edited = editedOf(series, from, fields.startsLocal)
  const sent = 'rrule' in fields ? (fields.rrule ?? null) : undefined
  const { startsLocal, rrule, moved } = plan(series, sent, edited, from)
  const next: Series = {
    startsLocal,
    rrule: keptBefore(stop, series, from, sent, { startsLocal, rrule }),
    timeZone: fields.timeZone ?? series.timeZone,
    durationMinutes: fields.durationMinutes ?? series.durationMinutes,
  }
  assertFits({ ...series, startsLocal: from }, next, sent)
  return { next, moved }
}

/**
 * From one occurrence on: the series stops just before it and a new series starts at it, so the
 * past stays as it happened.
 */
async function editFollowing(e: Edit) {
  const { tx, ctx, series, fields, attendeeIds, members, projectId } = e
  const { workspaceId, now } = ctx
  const recurrenceId = e.recurrenceId!
  assertOccurs(series, recurrenceId)
  const before = await asItWas(tx, series, recurrenceId)
  await tx
    .update(meetings)
    .set({ rrule: endedBefore(series, recurrenceId), changedById: ctx.by, updatedAt: now })
    .where(within(scoped(meetings, workspaceId), eq(meetings.id, series.id)))

  const nextId = newId(meetingId)
  const { next, moved } = followingAs(series, recurrenceId, fields, e.stop)
  const carried = projectId !== undefined ? projectId : series.projectId
  await tx.insert(meetings).values({
    id: nextId,
    workspaceId,
    title: fields.title ?? series.title,
    ...newSeries(next),
    location: 'location' in fields ? (fields.location ?? null) : series.location,
    joinUrl: 'joinUrl' in fields ? (fields.joinUrl ?? null) : series.joinUrl,
    note: 'note' in fields ? (fields.note ?? null) : series.note,
    projectId: carried,
    madeById: ctx.by,
    changedById: ctx.by,
    createdAt: now,
    updatedAt: now,
  })
  await putAttendees(tx, {
    id: nextId,
    attendeeIds: attendeeIds ?? series.attendees.map((p) => p.id),
  })
  await copyDeletedAttendees(tx, series.id, nextId)
  const made = { workspaceId, id: nextId }
  if (members) await putMembers(tx, made, members)
  else if (series.members) await carryMembers(tx, made, chosenOf(series.members))
  await eventLog(tx, ctx).append(subject(nextId), 'created', {
    to: { title: fields.title ?? series.title, continuedFrom: series.id, from: recurrenceId },
    before,
  })
  // What is kept under the dates from the split on goes to the new series.
  await carryOver({
    tx,
    series,
    next,
    nextId,
    moved,
    from: recurrenceId,
    typed: { at: recurrenceId, fields },
  })
  await recomputeBounds(tx, nextId)
  return getOccurrence(tx, ctx, nextId, nowNamed(next, moved(recurrenceId)))
}

/** A whole series as a change leaves it, and where each of its dates goes. */
function wholeAs(
  series: SeriesRow,
  at: LocalTime | undefined,
  fields: Fields,
  stop: LocalTime | null,
) {
  const when = at ?? series.startsLocal
  const to = fields.startsLocal
  const edited = at
    ? editedOf(series, at, to)
    : to === undefined
      ? null
      : { at: when, shown: when, to }
  // Without `at` the time sent is the series' own start and the rule stays as it is.
  const sent = at || fields.rrule !== undefined ? fields.rrule : series.rrule
  const planned = plan(series, sent, edited, series.startsLocal)
  const startsLocal = at ? planned.startsLocal : (to ?? series.startsLocal)
  const { rrule } = planned
  const next: Series = {
    startsLocal,
    rrule: keptBefore(stop, series, series.startsLocal, fields.rrule, { startsLocal, rrule }),
    timeZone: fields.timeZone ?? series.timeZone,
    durationMinutes: fields.durationMinutes ?? series.durationMinutes,
  }
  assertFits(series, next, fields.rrule)
  return { next, moved: planned.moved }
}

/** Whether a change renames a series' dates, or changes the instants they fall at. */
const renamesDates = (fields: Fields) =>
  (['startsLocal', 'rrule', 'timeZone', 'durationMinutes'] as const).some(
    (name) => fields[name] !== undefined,
  )

/** What an edit of a whole series made of it, and what `takeBackChange` knows the edit by. */
type EditedAll = { named: LocalTime; change: string | null }

async function editAll(e: Edit): Promise<EditedAll> {
  const { tx, ctx, series, at, attendeeIds, members, projectId } = e
  const { workspaceId, now } = ctx
  const { next: after, moved } = wholeAs(series, at, e.fields, e.stop)
  const { startsLocal, rrule } = after
  const fields: Fields = {
    ...e.fields,
    ...(startsLocal !== series.startsLocal && { startsLocal }),
    ...(rrule !== series.rrule && { rrule }),
  }
  if (e.fields.startsLocal !== undefined) fields.startsLocal = startsLocal
  const dated = renamesDates(e.fields)
  const isUndoable =
    dated && [attendeeIds, members, projectId].every((other) => other === undefined)
  const before = isUndoable ? await wholeAsItWas(tx, series, Object.keys(e.fields)) : null
  await tx
    .update(meetings)
    // `null` unfiles the meeting; absent leaves it where it is.
    .set({
      ...fields,
      ...(projectId !== undefined ? { projectId } : {}),
      changedById: ctx.by,
      updatedAt: now,
    })
    .where(within(scoped(meetings, workspaceId), eq(meetings.id, series.id)))
  const lost = dated
    ? await carryOver({
        tx,
        series,
        next: after,
        nextId: series.id,
        moved,
        from: null,
        typed: at ? { at, fields: e.fields } : undefined,
      })
    : 0
  const log = eventLog(tx, ctx)
  const change = before && randomUUID()
  // Said once, on the first of the changes: they share an instant.
  let kept = before && {
    change,
    before,
    after: wholeAsItIs(await getMeeting(tx, ctx, series.id), Object.keys(e.fields)),
    ...(lost > 0 && { stands: true }),
  }
  for (const field of [
    'title',
    'startsLocal',
    'timeZone',
    'durationMinutes',
    'rrule',
    'location',
    'joinUrl',
  ] as const) {
    const next = fields[field]
    if (next !== undefined && next !== series[field]) {
      await log.append(subject(series.id), 'field_changed', {
        field,
        from: series[field],
        to: next,
        ...kept,
      })
      kept = null
    }
  }
  if (projectId !== undefined && projectId !== series.projectId) {
    await log.append(subject(series.id), 'field_changed', {
      field: 'projectId',
      from: series.projectId,
      to: projectId,
    })
  }
  if (attendeeIds) {
    await putAttendees(tx, { id: series.id, attendeeIds })
    await log.append(subject(series.id), 'field_changed', {
      field: 'attendees',
      from: series.attendees.map((a) => a.id),
      to: attendeeIds,
    })
  }
  if (members && series.members) {
    const from = chosenOf(series.members)
    const to = inOrder(members)
    if (!isDeepStrictEqual(from, to)) {
      await putMembers(tx, series, to)
      await log.append(subject(series.id), 'field_changed', { field: 'members', from, to })
    }
  }
  const named = nowNamed(after, moved(at ?? series.startsLocal))
  return {
    named,
    change: change && ((await isKept(tx, workspaceId, series.id, change)) ? change : null),
  }
}

type Undo = DeletedResponse['undo']

/** One occurrence, as an `EXDATE`. It has its own way back, so the delete keeps no copy. */
async function cancelOne({ tx, ctx, series, recurrenceId }: Cancel): Promise<Undo> {
  assertOccurs(series, recurrenceId!)
  // A move of its own is kept under the cancellation, for taking it back.
  await tx
    .insert(meetingExceptions)
    .values({ meetingId: series.id, recurrenceId: recurrenceId!, cancelled: true })
    .onConflictDoUpdate({
      target: [meetingExceptions.meetingId, meetingExceptions.recurrenceId],
      set: { cancelled: true },
    })
  await touch(tx, ctx, series.id)
  await recomputeBounds(tx, series.id)
  return null
}

/**
 * Undoes cancelling one occurrence: it is back where it was, moved or not. One not cancelled is
 * left as it is.
 */
export async function restoreOccurrence(
  db: Db,
  ctx: Actor,
  id: MeetingId,
  recurrenceId: LocalTime,
): Promise<void> {
  await db.transaction(async (tx) => {
    const series = await lockMeeting(tx, ctx, id)
    assertOccurs(series, recurrenceId)
    const one = sql`meeting_id = ${series.id} and recurrence_id = ${recurrenceId}`
    // One with nothing of its own left to say goes, or it would read as edited.
    await tx.execute(sql`
      delete from meeting_exceptions
      where ${one} and cancelled and starts_local is null and duration_minutes is null
    `)
    await tx.execute(sql`update meeting_exceptions set cancelled = false where ${one}`)
    await touch(tx, ctx, series.id)
    await recomputeBounds(tx, series.id)
  })
}

/** Meetings that took place go only when whoever cancels has said how many they are. */
function assertHeldKnown(
  parts: readonly SeriesRow[],
  { series, recurrenceId, ctx: { now }, held }: Cancel,
) {
  const begun = parts
    .flatMap((s) => expand(s, { from: new Date(0), to: now }))
    .filter((o) => o.startsAt <= now)
    .filter((o) => o.meetingId !== series.id || o.recurrenceId >= recurrenceId!).length
  if (begun !== (held ?? 0)) throw new AlreadyHeldError(begun)
}

/** A whole meeting, or all the parts of its series that are `gone`. */
const removeParts = ({ tx, ctx, series }: Cancel, gone: readonly SeriesRow[]) =>
  remove({
    tx,
    ctx,
    series,
    gone,
    span: { span: series.rrule ? 'whole' : 'once' },
  })

async function cancelFollowing(c: Cancel): Promise<Undo> {
  const { tx, ctx, series, recurrenceId } = c
  const { workspaceId, now } = ctx
  assertOccurs(series, recurrenceId!)
  // Every one after it includes those of the parts that took over later.
  const later: SeriesRow[] = []
  const all = await partsOf(tx, workspaceId, series.id)
  for (const id of all) {
    const part = id === series.id ? null : await lockMeeting(tx, ctx, id)
    if (part && part.startsLocal > recurrenceId!) later.push(part)
  }
  assertHeldKnown([series, ...later], c)
  const span = { span: 'end', from: recurrenceId! } as const
  // From the first occurrence on is all of this part: ending the rule there leaves a series that
  // never happens. With no part before it, that is the whole series.
  if (recurrenceId === series.startsLocal) {
    const gone = [...later, series]
    if (gone.length === all.length) return removeParts(c, gone)
    return remove({ tx, ctx, series, gone, span })
  }
  const rrule = endedBefore(series, recurrenceId!)
  const ended = { from: recurrenceId!, rrule }
  const undo = await remove({ tx, ctx, series, gone: later, span, ended })
  await tx
    .update(meetings)
    .set({ rrule, changedById: ctx.by, updatedAt: now })
    .where(within(scoped(meetings, workspaceId), eq(meetings.id, series.id)))
  await tx.execute(sql`
    delete from meeting_exceptions
    where meeting_id = ${series.id} and recurrence_id >= ${recurrenceId!}
  `)
  await recomputeBounds(tx, series.id)
  return undo
}

/** The series, or the one part of it that was named: the others stay. */
const cancelAll = (c: Cancel): Promise<Undo> => removeParts(c, [c.series])

export async function createMeeting(
  db: Db,
  ctx: Actor,
  body: CreateMeetingBody,
): Promise<OccurrenceRow> {
  const { workspaceId, now } = ctx
  return db.transaction(async (tx) => {
    const id = body.id ?? newId(meetingId)
    const named = { type: 'meeting', id: body.id, entity: 'Meeting' } as const
    if (await madeBefore(tx, ctx, meetings, named)) {
      const made = await lockMeeting(tx, ctx, id)
      return getOccurrence(tx, ctx, id, made.startsLocal)
    }
    assertItsOwn(ctx.isTeam, body)
    if (body.projectId) await assertProjectsVisible(tx, workspaceId, [body.projectId])
    await assertPeopleVisible(tx, workspaceId, body.attendeeIds ?? [])
    assertRule(body.rrule, body.startsLocal)
    await tx.insert(meetings).values({
      id,
      workspaceId,
      title: body.title,
      ...newSeries({
        startsLocal: body.startsLocal,
        timeZone: body.timeZone,
        durationMinutes: body.durationMinutes,
        rrule: body.rrule ?? null,
      }),
      location: body.location ?? null,
      joinUrl: body.joinUrl ?? null,
      note: body.note ?? null,
      projectId: body.projectId ?? null,
      madeById: ctx.by,
      changedById: ctx.by,
      createdAt: now,
      updatedAt: now,
    })
    await putAttendees(tx, { id, attendeeIds: body.attendeeIds ?? [] })
    if (ctx.isTeam) await putMembers(tx, { workspaceId, id }, body.members ?? 'team')
    await eventLog(tx, ctx).append(subject(id), 'created', {
      to: { title: body.title, startsLocal: body.startsLocal, projectId: body.projectId ?? null },
    })
    return getOccurrence(tx, ctx, id, body.startsLocal)
  })
}

/** What an edit names besides the meeting's own fields must be in the workspace. */
async function assertVisible(tx: Tx, { workspaceId, members }: SeriesRow, patch: UpdateSeriesBody) {
  assertItsOwn(members !== null, patch)
  if (patch.projectId) await assertProjectsVisible(tx, workspaceId, [patch.projectId])
  if (patch.attendeeIds) await assertPeopleVisible(tx, workspaceId, patch.attendeeIds)
}

/** Who changed a field last. When one date of a series is, is not in the log. */
const whoseIn = (tx: Tx, ctx: Actor, series: SeriesRow) =>
  inTheLog(
    tx,
    ctx,
    subject(series.id),
    (field) =>
      series.rrule && (field === 'startsLocal' || field === 'durationMinutes')
        ? undefined
        : isOfField(field),
    series.changedById,
  )

/** Throws when one of these fields of the series is not so any more; `at` as in the patch. */
async function assertSeriesStill(
  tx: Tx,
  ctx: Actor,
  series: SeriesRow,
  ifStill: NonNullable<UpdateSeriesBody['ifStill']>,
  next: UpdateSeriesBody,
): Promise<void> {
  const { at } = next
  const toCompare = async ({ members, ...fields }: typeof ifStill) => ({
    ...fields,
    ...(members && { members: await withoutLeft(tx, ctx.workspaceId, members) }),
  })
  // A date that is cancelled or not there any more has no start to be the same.
  const one = at ? occurrenceIn(series, at) : series
  const now = {
    ...series,
    startsLocal: one?.startsLocal,
    members: series.members && chosenOf(series.members),
  }
  await assertStill(
    tx,
    ctx,
    { ifStill: await toCompare(ifStill), next: await toCompare(next), now },
    whoseIn(tx, ctx, series),
  )
}

/** The same of one date of it. */
const assertOccurrenceStill = (
  tx: Tx,
  ctx: Actor,
  series: SeriesRow,
  ifStill: NonNullable<UpdateOccurrenceBody['ifStill']>,
  next: UpdateOccurrenceBody,
  recurrenceId: LocalTime,
): Promise<void> =>
  assertStill(
    tx,
    ctx,
    { ifStill, next, now: occurrenceIn(series, recurrenceId) ?? {} },
    whoseIn(tx, ctx, series),
  )

type ReplacedOfSeries = Pick<z.input<typeof changedSeries>, 'replaced'>

/** A change of when it starts can change its rule too, which its Undo then gives back with it. */
const replacedOfSeries = (
  ctx: Actor,
  { rrule, ...patch }: UpdateSeriesBody,
  series: SeriesRow,
): ReplacedOfSeries => {
  const isDated = rrule !== undefined || patch.startsLocal !== undefined
  const { attendees: _, members, ...was } = series
  return replacedBy(
    ctx,
    { ...patch, ...(isDated && { startsLocal: true, rrule: true }) },
    { ...was, ...(members && { members: chosenOf(members) }) },
  ) as ReplacedOfSeries
}

/** Changes the whole series. */
export async function updateSeries(
  db: Queryable,
  ctx: Actor,
  id: MeetingId,
  patch: UpdateSeriesBody,
): Promise<SeriesRow & Pick<EditedAll, 'change'> & ReplacedOfSeries> {
  const { workspaceId } = ctx
  return db.transaction(async (tx) => {
    const series = await lockMeeting(tx, ctx, id)
    await assertVisible(tx, series, patch)
    const { attendeeIds, members: asked, projectId, at, ifStill, ...fields } = patch
    if (ifStill) await assertSeriesStill(tx, ctx, series, ifStill, patch)
    // An Undo brings back those who are still in the team.
    const members = asked && ifStill ? await withoutLeft(tx, workspaceId, asked) : asked
    if (at !== undefined) assertOccurs(series, at)
    const stop = await nextPartFrom(tx, workspaceId, id)
    const edit = { tx, ctx, series, fields, at, attendeeIds, members, projectId, stop }
    const { change } = await editAll({ ...edit, recurrenceId: undefined })
    await recomputeBounds(tx, id)
    return { ...(await getMeeting(tx, ctx, id)), change, ...replacedOfSeries(ctx, patch, series) }
  })
}

/**
 * Moves one occurrence or changes its length. A meeting that happens once has one occurrence, so
 * moving it is moving the meeting.
 */
export async function updateOccurrence(
  db: Db,
  ctx: Actor,
  id: MeetingId,
  recurrenceId: LocalTime,
  patch: UpdateOccurrenceBody,
): Promise<OccurrenceRow & { replaced?: Partial<UpdateOccurrenceBody> }> {
  const { ifStill, ...fields } = patch
  return db.transaction(async (tx) => {
    const series = await lockMeeting(tx, ctx, id)
    const was = occurrenceIn(series, recurrenceId)
    const replaced = was && replacedBy(ctx, patch, was)
    if (ifStill) await assertOccurrenceStill(tx, ctx, series, ifStill, fields, recurrenceId)
    // Neither changes a rule, which alone could run on past the next part.
    const others = { attendeeIds: undefined, members: undefined, projectId: undefined }
    const edit = { tx, ctx, series, fields, recurrenceId, ...others, stop: null }
    if (series.rrule) {
      const moved = await editOne(edit)
      await recomputeBounds(tx, id)
      return { ...moved, ...replaced }
    }
    assertOccurs(series, recurrenceId)
    await editAll({ ...edit, at: recurrenceId })
    await recomputeBounds(tx, id)
    const after = await getMeeting(tx, ctx, id)
    return { ...(await getOccurrence(tx, ctx, id, after.startsLocal)), ...replaced }
  })
}

/**
 * Changes a series from one occurrence on, as a new series that takes over there. A meeting that
 * happens once has nothing after its occurrence to change.
 */
export async function continueSeries(
  db: Db,
  ctx: Actor,
  id: MeetingId,
  { from, ...patch }: SuccessorBody,
): Promise<OccurrenceRow & Pick<EditedAll, 'change'> & ReplacedOfSeries> {
  const { workspaceId } = ctx
  return db.transaction(async (tx) => {
    const series = await lockMeeting(tx, ctx, id)
    if (!series.rrule) throw new OnceOnlyError()
    await assertVisible(tx, series, patch)
    const { attendeeIds, members, projectId, ...fields } = patch
    const edit = {
      tx,
      ctx,
      series,
      fields,
      recurrenceId: from,
      attendeeIds,
      members,
      projectId,
      stop: await nextPartFrom(tx, workspaceId, id),
    }
    // From the first occurrence on is the whole series, changed where it is: a split there would
    // leave the old one with nothing left to happen.
    if (from !== series.startsLocal) {
      const next = await editFollowing(edit)
      await recomputeBounds(tx, id)
      return { ...next, change: null }
    }
    assertOccurs(series, from)
    const { named, change } = await editAll({ ...edit, at: from })
    await recomputeBounds(tx, id)
    return {
      ...(await getOccurrence(tx, ctx, id, named)),
      change,
      ...replacedOfSeries(ctx, patch, series),
    }
  })
}

/**
 * How many dates changed on their own a change to a series would lose: moved or of another
 * length, and cancelled. The body is the change's own, with `from` for one from a date on.
 */
export async function lostBy(
  q: Queryable,
  reader: Reader,
  id: MeetingId,
  {
    from: since,
    at,
    attendeeIds: _people,
    members: _members,
    projectId: _project,
    ...fields
  }: LostBody,
): Promise<LostResponse> {
  const series = await getMeeting(q, reader, id)
  if (!series.rrule || !renamesDates(fields)) return { moved: 0, cancelled: 0 }
  const shown = since ?? at
  if (shown !== undefined) assertOccurs(series, shown)
  // From its first date on is the whole series, as `continueSeries` has it.
  const from = since === undefined || since === series.startsLocal ? null : since
  const stop = await nextPartFrom(q, reader.workspaceId, id)
  const { next, moved } = from
    ? followingAs(series, from, fields, stop)
    : wholeAs(series, shown, fields, stop)
  const typed = shown === undefined ? undefined : { at: shown, fields }
  const { lost } = rekey(series, next, moved, exceptionsReached({ series, from, typed }), [])
  return {
    moved: lost.filter((e) => !e.cancelled && (e.startsLocal ?? e.durationMinutes) !== null).length,
    cancelled: lost.filter((e) => e.cancelled).length,
  }
}

const CANCELS: Record<Scope, (c: Cancel) => Promise<Undo>> = {
  one: cancelOne,
  following: cancelFollowing,
  all: cancelAll,
}

/**
 * Cancels a whole series, one occurrence of it, or everything from one on. A meeting that happens
 * once is cancelled whole, whichever of its occurrences is named: it has only the one.
 */
export async function cancelMeeting(
  db: Db,
  ctx: Actor,
  id: MeetingId,
  scope: Scope,
  recurrenceId?: LocalTime,
  /** `whole`, with `all`: every part of the series; else the one named. `held` as in `Cancel`. */
  { whole = false, held }: { whole?: boolean; held?: number | undefined } = {},
): Promise<Undo> {
  const { workspaceId } = ctx
  return db.transaction(async (tx) => {
    await lockDeletions(tx, workspaceId)
    const series = await lockMeeting(tx, ctx, id)
    if (recurrenceId !== undefined && !series.rrule) assertOccurs(series, recurrenceId)
    const reach = series.rrule ? scope : 'all'
    const cancel = { tx, ctx, series, recurrenceId, held }
    if (scope === 'following' && reach === 'all') assertHeldKnown([series], cancel)
    if (!whole || reach !== 'all') return CANCELS[reach](cancel)
    const parts: SeriesRow[] = []
    for (const part of await partsOf(tx, workspaceId, id)) {
      if (part !== id) parts.push(await lockMeeting(tx, ctx, part))
    }
    return removeParts(cancel, [...parts, series])
  })
}
