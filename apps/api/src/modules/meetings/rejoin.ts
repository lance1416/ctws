import { idFrom, localTime, type MeetingId, meetingId } from '@ctws/contracts'
import { and, eq, gte, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db, Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { NotFound } from '../../platform/errors'
import type { LocalTime } from '../../platform/zone'
import { fold } from '../../shell/tombstones'
import { recomputeBounds } from './bounds'
import { ChangedSinceError } from './errors'
import { keysMade } from './occurrences'
import { getOccurrence, lockMeeting, type OccurrenceRow, type SeriesRow } from './queries'
import { meetingExceptions, meetings } from './tables'

const heldNote = z.object({
  id: z.string(),
  occurrenceId: localTime.nullable(),
  heldAt: z.coerce.date().nullable(),
})

/** What a change from one occurrence on takes from the series it splits. */
const asWas = z.object({
  rrule: z.string(),
  exceptions: z.array(
    z.object({
      recurrenceId: localTime,
      cancelled: z.boolean(),
      startsLocal: localTime.nullable(),
      durationMinutes: z.number().nullable(),
    }),
  ),
  notes: z.array(heldNote),
})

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

/** Read before the split writes anything, and kept with the new series' `created` event. */
export async function asItWas(
  tx: Tx,
  series: SeriesRow,
  from: LocalTime,
): Promise<z.input<typeof asWas>> {
  return {
    rrule: series.rrule!,
    exceptions: series.exceptions
      .filter((e) => e.recurrenceId >= from)
      .map(({ recurrenceId, cancelled, startsLocal, durationMinutes }) => ({
        recurrenceId,
        cancelled,
        startsLocal,
        durationMinutes,
      })),
    notes: (await notesOn(tx, series.id)).filter(
      (n) => n.occurrenceId !== null && n.occurrenceId >= from,
    ),
  }
}

/**
 * Undoes a change from one occurrence on: the series it made is taken away, and the one before
 * happens as it did. What was connected to the new one meanwhile goes to the one before. A change
 * to either since would be lost, so it is refused then.
 */
export async function rejoinSeries(db: Db, ctx: Actor, id: MeetingId): Promise<OccurrenceRow> {
  const { workspaceId, now } = ctx
  return db.transaction(async (tx) => {
    const made = await lockMeeting(tx, workspaceId, id)
    const [event] = rowsOf(
      await tx.execute(sql`
        select payload from events
        where workspace_id = ${workspaceId} and object_type = 'meeting' and object_id = ${id}
          and type = 'created'`),
      z.object({ payload: z.unknown() }),
    )
    const split = madeBySplit.safeParse(event?.payload)
    if (!split.success) throw new NotFound('Change')
    const { to, before } = split.data
    const earlier = await lockMeeting(tx, workspaceId, idFrom(meetingId, to.continuedFrom)).catch(
      (error: unknown) => {
        throw error instanceof NotFound ? new ChangedSinceError() : error
      },
    )
    // Every write to a series stamps it, and the split stamped both with one moment.
    const then = made.createdAt.getTime()
    if (made.updatedAt.getTime() !== then || earlier.updatedAt.getTime() !== then) {
      throw new ChangedSinceError()
    }

    // A note written since keeps its date where the series before has that date.
    const known = new Map(before.notes.map((n) => [n.id, n]))
    const written = (await notesOn(tx, id)).flatMap((n) =>
      n.occurrenceId !== null && !known.has(n.id) ? [n.occurrenceId] : [],
    )
    const dates = keysMade({ ...earlier, rrule: before.rrule }, written)
    if (written.some((date) => !dates.has(date))) throw new ChangedSinceError()

    for (const note of await notesOn(tx, id)) {
      const was = known.get(note.id)
      if (!was) continue
      await tx.execute(sql`
        update notes set occurrence_id = ${was.occurrenceId},
          held_at = ${was.heldAt?.toISOString() ?? null}::timestamptz
        where id = ${note.id}`)
    }
    await fold(tx, ctx, 'meeting', id, earlier.id)
    await tx.execute(sql`
      insert into meeting_deleted_attendees (meeting_id, person_id)
      select ${earlier.id}::uuid, person_id from meeting_deleted_attendees where meeting_id = ${id}
      on conflict do nothing`)
    await tx.execute(sql`delete from events where object_type = 'meeting' and object_id = ${id}`)
    await tx.delete(meetings).where(within(scoped(meetings, workspaceId), eq(meetings.id, id)))

    await tx
      .update(meetings)
      .set({ rrule: before.rrule, updatedAt: now })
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
