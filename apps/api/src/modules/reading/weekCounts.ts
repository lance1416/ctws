import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { rowsOf } from '../../platform/db/raw'
import type { WeekCounts } from '../../shell/module'
import { finishedIn } from './finished'

const counted = z.object({ finished: z.coerce.number().int() })

/** The review's "Reading finished": items marked done in the week, once each, and still here. */
export const readingWeekCounts: WeekCounts = async (q, workspaceId, window) => {
  const result = await q.execute(
    sql`select count(*) as finished from (${finishedIn(workspaceId, window)}) f`,
  )
  return { readingFinished: rowsOf(result, counted)[0]!.finished }
}
