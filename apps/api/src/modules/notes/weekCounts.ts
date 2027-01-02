import { type MeetingId, meetingId, type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { scoped } from '../../platform/db/scope'
import type { HubPart } from '../../shell/hub'
import type { WeekCounts } from '../../shell/module'
import { notes } from './tables'

const noted = z.object({ meeting: meetingId })

/** The meeting of each occurrence held in the window that has a note hung on it, one or more. */
async function meetingsNoted(
  q: Queryable,
  workspaceId: WorkspaceId,
  window: { from: Date; to: Date },
): Promise<MeetingId[]> {
  const result = await q.execute(sql`
    select distinct anchor_id as meeting, occurrence_id
    from notes
    where ${scoped(notes, workspaceId)}
      and anchor_type = 'meeting'
      and occurrence_id is not null
      and held_at >= ${window.from.toISOString()}::timestamptz
      and held_at < ${window.to.toISOString()}::timestamptz
  `)
  return rowsOf(result, noted).map((r) => r.meeting)
}

/** The review's "With notes". */
export const noteWeekCounts: WeekCounts = async (q, workspaceId, window) => ({
  meetingsWithNotes: (await meetingsNoted(q, workspaceId, window)).length,
})

export const noteHub: HubPart<'noted'> = {
  noted: (q, at, window) => meetingsNoted(q, at.workspaceId, window),
}
