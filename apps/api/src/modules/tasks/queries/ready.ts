import { type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import type { z } from 'zod'
import type { Queryable } from '../../../platform/db/client'
import { rowsOf } from '../../../platform/db/raw'
import { localDay } from '../../../platform/db/time'
import { isLeafSql, pathRow, pathSql, TASK_COLUMNS } from './rows'
import { type OfPerson, ofPersonSql, taskFinishedSql, visibleTasks } from './scope'

const readyRow = pathRow.omit({ parentTitle: true })
export type ReadyTask = z.output<typeof readyRow>

/**
 * Leaves that could be started now: to do, in an unarchived project that is not the
 * inbox, waiting for no unfinished task and not planned for a later day. What is in the inbox is still to be sorted, not a next
 * step. Parents are never here, since their status is their children's. Oldest plan
 * first: a task planned for a day comes before one with no day, then by deadline, then by place
 * in its tree.
 */
export async function listReady(
  q: Queryable,
  workspaceId: WorkspaceId,
  timezone: string,
  now: Date,
  person: OfPerson,
): Promise<ReadyTask[]> {
  const result = await q.execute(sql`
    select
      ${TASK_COLUMNS},
      p.name as "projectName",
      ${pathSql('t')} as path
    from tasks t
    join projects p on p.id = t.project_id
    where ${visibleTasks(workspaceId, { task: 't', project: 'p' })}
      and p.archived_at is null
      and ${ofPersonSql('t', person)}
      and not p.is_inbox
      and t.status = 'todo'
      and (t.scheduled_on is null or t.scheduled_on <= ${localDay(now, timezone)})
      and ${isLeafSql('t')}
      and not exists (
        select 1 from task_dependencies d
        join tasks blocker on blocker.id = d.blocker_id
        where d.blocked_id = t.id
          and blocker.deleted_at is null
          and not ${taskFinishedSql('blocker')}
      )
    order by t.scheduled_on asc nulls last, t.due_at asc nulls last, p.rank, t.rank, t.id
  `)
  return rowsOf(result, readyRow)
}
