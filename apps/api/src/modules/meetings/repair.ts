import { ruleEndingAt } from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Db } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { endedBefore } from './occurrences'
import { meetings } from './tables'

const splitRow = z.object({
  id: z.string(),
  rrule: z.string(),
  startsLocal: z.string(),
  timeZone: z.string(),
  durationMinutes: z.number(),
  split: z.string(),
})

/**
 * A series split by an earlier version ends a minute before the split, so it says "until" a day
 * it has no meeting on. Ends each at its last meeting: the same meetings as before. Run at each
 * start, it finds nothing the second time.
 */
export async function endSplitSeries(db: Db): Promise<number> {
  const found = await db.execute(sql`
    select m.id::text, m.rrule, m.starts_local as "startsLocal", m.time_zone as "timeZone",
      m.duration_minutes as "durationMinutes", e.payload #>> '{to,from}' as split
    from events e
    join meetings m on m.id = (e.payload #>> '{to,continuedFrom}')::uuid
    where e.object_type = 'meeting' and e.type = 'created' and m.rrule is not null
      and e.payload #>> '{to,from}' is not null
  `)
  let ended = 0
  for (const { id, split, ...series } of rowsOf(found, splitRow)) {
    const before = new Date(Date.parse(`${split}:00Z`) - 60_000).toISOString().slice(0, 19)
    if (ruleEndingAt(series.rrule, before) !== series.rrule) continue
    await db
      .update(meetings)
      .set({ rrule: endedBefore(series, split) })
      .where(eq(meetings.id, id as (typeof meetings.$inferSelect)['id']))
    ended += 1
  }
  return ended
}
