import { isDeepStrictEqual } from 'node:util'
import { idFrom, localTime, type MeetingId, meetingId, type WorkspaceId } from '@ctws/contracts'
import { and, eq, gte, sql } from 'drizzle-orm'
import { z } from 'zod'
import { lockDeletions } from '../../platform/db/locks'
import type { Db, Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { NotFound } from '../../platform/errors'
import type { LocalTime } from '../../platform/zone'
import { changedBy, lastChangedBy } from '../../shell/members'
import { fold } from '../../shell/tombstones'
import { recomputeBounds } from './bounds'
import { changedSince } from './errors'
import { keysMade, type Series } from './occurrences'
import {
  getMeeting,
  getOccurrence,
  lockMeeting,
  type OccurrenceRow,
  type SeriesRow,
} from './queries'
import { meetingExceptions, meetings } from './tables'

const heldNote = z.object({
  id: z.string(),
  occurrenceId: z.string().nullable(),
  heldAt: z.coerce.date().nullable(),
})

const kept = {
  exceptions: z.array(
    z.object({
      recurrenceId: localTime,
      cancelled: z.boolean(),
      startsLocal: localTime.nullable(),
      durationMinutes: z.number().nullable(),
    }),
  ),
  notes: z.array(heldNote),
}
/** What a change from one occurrence on takes from the series it splits. */
const asWas = z.object({ rrule: z.string(), ...kept })

const seriesFields = z
  .object({
    title: z.string(),
    startsLocal: localTime,
    timeZone: z.string(),
    durationMinutes: z.number(),
    rrule: z.string().nullable(),
    location: z.string().nullable(),
    joinUrl: z.string().nullable(),
    note: z.string().nullable(),
  })
  .partial()
/** What a change of when a whole series falls takes from it. */
const wholeAsWas = z.object({ fields: seriesFields, ...kept })
/** The same as the change left it: undone only while it is still so. */
const wholeAsLeft = wholeAsWas.pick({ fields: true, exceptions: true })

/** A `created` event of a series that continues another, with what undoing it needs. */
const madeBySplit = z.object({
  to: z.object({ continuedFrom: z.string(), from: localTime }),
  before: asWas,
})

const notesOn = async (tx: Tx, id: MeetingId) =>
  rowsOf(
    await tx.execute(sql`
      select id, occurrence_id as "occurrenceId", held_at as "heldAt" from notes
      where anchor_type = 'meeting' and anchor_id = ${id}`),
    heldNote,
  )

const exceptionsOf = (series: SeriesRow) =>
  series.exceptions.map(({ recurrenceId, cancelled, startsLocal, durationMinutes }) => ({
    recurrenceId,
    cancelled,
    startsLocal,
    durationMinutes,
  }))

/** Read before the split writes anything, and kept with the new series' `created` event. */
export async function asItWas(
  tx: Tx,
  series: SeriesRow,
  from: LocalTime,
): Promise<z.input<typeof asWas>> {
  return {
    rrule: series.rrule!,
    exceptions: exceptionsOf(series).filter((e) => e.recurrenceId >= from),
    notes: (await notesOn(tx, series.id)).filter(
      (n) => n.occurrenceId !== null && n.occurrenceId >= from,
    ),
  }
}

const DATED = ['startsLocal', 'timeZone', 'durationMinutes', 'rrule'] as const

/** A series' dates, and the other fields a change names. */
export function wholeAsItIs(
  series: SeriesRow,
  changed: readonly string[],
): z.input<typeof wholeAsLeft> {
  const names = new Set([...DATED, ...changed])
  return {
    fields: Object.fromEntries(
      Object.keys(seriesFields.shape)
        .filter((name) => names.has(name))
        .map((name) => [name, series[name as keyof SeriesRow]]),
    ),
    exceptions: exceptionsOf(series).sort((a, b) => (a.recurrenceId < b.recurrenceId ? -1 : 1)),
  }
}

/** Read before a change to the whole series writes anything, and kept with its event. */
export async function wholeAsItWas(
  tx: Tx,
  series: SeriesRow,
  changed: readonly string[],
): Promise<z.input<typeof wholeAsWas>> {
  return {
    ...wholeAsItIs(series, changed),
    notes: (await notesOn(tx, series.id)).filter((n) => n.occurrenceId !== null),
  }
}

/**
 * Gives the notes a change moved the dates they had. One written since keeps its own, where the
 * series as it was has that date; else the change is not undone.
 */
async function notesBack(
  tx: Tx,
  ctx: Actor,
  id: MeetingId,
  before: readonly z.output<typeof heldNote>[],
  was: Series,
): Promise<void> {
  const known = new Map(before.map((n) => [n.id, n]))
  const notes = await notesOn(tx, id)
  const written = notes.flatMap((n) =>
    n.occurrenceId !== null && !known.has(n.id) ? [n.occurrenceId] : [],
  )
  const dates = keysMade(was, written)
  if (written.some((date) => !dates.has(date))) throw await changedSince(tx, ctx, null)
  for (const note of notes) {
    const then = known.get(note.id)
    if (!then) continue
    await tx.execute(sql`
      update notes set occurrence_id = ${then.occurrenceId},
        held_at = ${then.heldAt?.toISOString() ?? null}::timestamptz
      where id = ${note.id}`)
  }
}

/** The `field_changed` event of a series that keeps what undoing `change` needs. */
const keptAs = (workspaceId: WorkspaceId, id: MeetingId, change: string) => sql`
  workspace_id = ${workspaceId} and object_type = 'meeting' and object_id = ${id}
    and type = 'field_changed' and payload ->> 'change' = ${change}`

/** Of the person himself, or of nobody known: an Undo belongs to who made the change. */
const isOwn = ({ by }: Actor) => sql`(by_id is null or by_id is not distinct from ${by})`

/** Whether a change can be undone: one that took back the last leaves no event, nor does that. */
export const isKept = async (
  tx: Tx,
  workspaceId: WorkspaceId,
  id: MeetingId,
  change: string,
): Promise<boolean> =>
  rowsOf(
    await tx.execute(sql`select id from events where ${keptAs(workspaceId, id, change)}`),
    z.object({ id: z.string() }),
  ).length > 0

/**
 * Undoes one change of when a whole series falls: its dates, those moved or cancelled on their own
 * among them, and their notes are as they were. A change to any of that since would be lost, so it
 * is refused then. Undone already, or made by somebody else, it is not found.
 */
export async function takeBackChange(
  db: Db,
  ctx: Actor,
  id: MeetingId,
  change: string,
): Promise<SeriesRow> {
  const { workspaceId } = ctx
  return db.transaction(async (tx) => {
    const series = await lockMeeting(tx, workspaceId, id)
    const [event] = rowsOf(
      await tx.execute(sql`
        select payload, occurred_at as at from events
        where ${keptAs(workspaceId, id, change)} and ${isOwn(ctx)}`),
      z.object({
        payload: z.object({ before: wholeAsWas, after: wholeAsLeft }),
        at: z.coerce.date(),
      }),
    )
    if (!event) throw new NotFound('Change')
    const { before, after } = event.payload
    const { fields, exceptions, notes } = before
    if (!isDeepStrictEqual(wholeAsItIs(series, Object.keys(fields)), after)) {
      throw await changedSince(tx, ctx, lastChangedBy(series))
    }

    await notesBack(tx, ctx, id, notes, { ...series, ...fields } as Series)
    await tx
      .update(meetings)
      .set({ ...fields, ...changedBy(ctx, ctx.now) } as Partial<typeof meetings.$inferInsert>)
      .where(within(scoped(meetings, workspaceId), eq(meetings.id, id)))
    await tx.delete(meetingExceptions).where(eq(meetingExceptions.meetingId, id))
    if (exceptions.length > 0) {
      await tx.insert(meetingExceptions).values(exceptions.map((e) => ({ ...e, meetingId: id })))
    }
    // A change and its Undo are as if neither had happened.
    await tx.execute(sql`
      delete from events where workspace_id = ${workspaceId} and object_type = 'meeting'
        and object_id = ${id} and type = 'field_changed'
        and occurred_at = ${event.at.toISOString()}::timestamptz`)
    await recomputeBounds(tx, id)
    return getMeeting(tx, workspaceId, id)
  })
}

/**
 * Undoes a change from one occurrence on: the series it made is taken away, and the one before
 * happens as it did. What was connected to the new one meanwhile goes to the one before. A change
 * to either since would be lost, so it is refused then; made by somebody else, it is not found.
 */
export async function rejoinSeries(db: Db, ctx: Actor, id: MeetingId): Promise<OccurrenceRow> {
  const { workspaceId } = ctx
  return db.transaction(async (tx) => {
    await lockDeletions(tx, workspaceId)
    const made = await lockMeeting(tx, workspaceId, id)
    const [event] = rowsOf(
      await tx.execute(sql`
        select payload from events
        where workspace_id = ${workspaceId} and object_type = 'meeting' and object_id = ${id}
          and type = 'created' and ${isOwn(ctx)}`),
      z.object({ payload: z.unknown() }),
    )
    const split = madeBySplit.safeParse(event?.payload)
    if (!split.success) throw new NotFound('Change')
    const { to, before } = split.data
    const earlier = await lockMeeting(tx, workspaceId, idFrom(meetingId, to.continuedFrom)).catch(
      async (error: unknown) => {
        throw error instanceof NotFound ? await changedSince(tx, ctx, null) : error
      },
    )
    // Every write to a series stamps it, and the split stamped both with one moment.
    const then = made.createdAt.getTime()
    const changed = [made, earlier].find((part) => part.updatedAt.getTime() !== then)
    if (changed) throw await changedSince(tx, ctx, lastChangedBy(changed))

    await notesBack(tx, ctx, id, before.notes, { ...earlier, rrule: before.rrule })
    await fold(tx, ctx, 'meeting', id, earlier.id)
    await tx.execute(sql`
      insert into meeting_deleted_attendees (meeting_id, person_id)
      select ${earlier.id}::uuid, person_id from meeting_deleted_attendees where meeting_id = ${id}
      on conflict do nothing`)
    await tx.execute(sql`delete from events where object_type = 'meeting' and object_id = ${id}`)
    await tx.delete(meetings).where(within(scoped(meetings, workspaceId), eq(meetings.id, id)))

    await tx
      .update(meetings)
      .set({ rrule: before.rrule, ...changedBy(ctx, ctx.now) })
      .where(within(scoped(meetings, workspaceId), eq(meetings.id, earlier.id)))
    await tx
      .delete(meetingExceptions)
      .where(
        and(
          eq(meetingExceptions.meetingId, earlier.id),
          gte(meetingExceptions.recurrenceId, to.from),
        ),
      )
    if (before.exceptions.length > 0) {
      await tx
        .insert(meetingExceptions)
        .values(before.exceptions.map((e) => ({ ...e, meetingId: earlier.id })))
    }
    await recomputeBounds(tx, earlier.id)
    return getOccurrence(tx, workspaceId, earlier.id, to.from)
  })
}
