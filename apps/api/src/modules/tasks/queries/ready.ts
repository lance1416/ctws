import { instant, type TaskId, taskId, type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../../platform/db/client'
import { rowsOf } from '../../../platform/db/raw'
import { scoped } from '../../../platform/db/scope'
import { anyOf } from '../../../platform/db/sql'
import { localDay } from '../../../platform/db/time'
import { events } from '../../../shell/events'
import { isLeafSql, pathRow, pathSql, TASK_COLUMNS } from './rows'
import { type OfPerson, ofPersonSql, taskFinishedSql, taskOpenSql, visibleTasks } from './scope'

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
  /**
   * For who reads all he is to do from his own hub, the tasks of a team with his name: one in its
   * inbox too, as having a person it is sorted; and one he does not know of yet, whatever it waits
   * for, or nothing would tell him of it.
   */
  isForHub = false,
): Promise<ReadyTask[]> {
  const isNew = isForHub
    ? sql`(
        t.status <> 'in_progress' and ${taskOpenSql('t')}
        and t.assigned_by_id is distinct from t.assignee_id and t.assignee_seen_at is null
      )`
    : sql`false`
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
      and (${isForHub} or not p.is_inbox)
      and (t.scheduled_on is null or t.scheduled_on <= ${localDay(now, timezone)})
      and ${isLeafSql('t')}
      and (${isNew} or (
        t.status = 'todo'
        and not exists (
          select 1 from task_dependencies d
          join tasks blocker on blocker.id = d.blocker_id
          where d.blocked_id = t.id
            and blocker.deleted_at is null
            and not ${taskFinishedSql('blocker')}
        )
      ))
    order by t.scheduled_on asc nulls last, t.due_at asc nulls last, p.rank, t.rank, t.id
  `)
  return rowsOf(result, readyRow)
}

const givenRow = z.object({ id: taskId, at: instant })

/** When each of these tasks was last given to somebody. */
export async function givenAt(
  q: Queryable,
  workspaceId: WorkspaceId,
  ids: readonly TaskId[],
): Promise<ReadonlyMap<TaskId, string>> {
  if (ids.length === 0) return new Map()
  const result = await q.execute(sql`
    select ev.object_id as id,
      to_char(max(ev.occurred_at) at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at
    from events ev
    where ${scoped(events, workspaceId, 'ev')}
      and ev.object_type = 'task' and ev.object_id = ${anyOf(ids)}
      and ev.type = 'assignee_changed'
    group by ev.object_id
  `)
  return new Map(rowsOf(result, givenRow).map((r) => [r.id, r.at]))
}
