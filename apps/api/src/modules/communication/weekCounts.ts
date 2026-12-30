import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { rowsOf } from '../../platform/db/raw'
import { scoped } from '../../platform/db/scope'
import type { WeekCounts } from '../../shell/module'
import { rowCameIn, rowWentOut } from './last'
import { communications } from './tables'

const counted = z.object({
  sent: z.coerce.number().int(),
  received: z.coerce.number().int(),
  met: z.coerce.number().int(),
})

/** The review's "Messages sent", "Messages received" and "Met in person", by when each happened. */
export const communicationWeekCounts: WeekCounts = async (q, workspaceId, window) => {
  const result = await q.execute(sql`
    select
      count(*) filter (where ${rowWentOut('communications')}) as sent,
      count(*) filter (where ${rowCameIn('communications')}) as received,
      count(*) filter (where channel = 'in_person') as met
    from communications
    where ${scoped(communications, workspaceId)}
      and occurred_at >= ${window.from.toISOString()}::timestamptz
      and occurred_at < ${window.to.toISOString()}::timestamptz
  `)
  const [row] = rowsOf(result, counted)
  const { sent, received, met } = row!
  // Its line only where someone was met.
  return { messagesSent: sent, messagesReceived: received, ...(met > 0 && { messagesMet: met }) }
}
