import type { MeetingId } from '@ctws/contracts'
import { eq } from 'drizzle-orm'
import type { Tx } from '../../platform/db/client'
import { seriesBounds } from './occurrences'
import { meetingExceptions, meetings } from './tables'

/**
 * Stores the span a series' occurrences lie in, as it is after a write to the series or its
 * exceptions; every write ends with it, so a read of a window can trust the span to skip by.
 */
export async function recomputeBounds(tx: Tx, id: MeetingId): Promise<void> {
  const [series] = await tx.select().from(meetings).where(eq(meetings.id, id))
  const exceptions = await tx
    .select()
    .from(meetingExceptions)
    .where(eq(meetingExceptions.meetingId, id))
  await tx.update(meetings).set(seriesBounds(series!, exceptions)).where(eq(meetings.id, id))
}
