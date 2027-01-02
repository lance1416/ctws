import {
  calendarDate,
  type DayResponse,
  type MyWork,
  projectId,
  taskId,
  TASK_STATUSES,
  type TaskStatus,
  type UserId,
  userId,
  type WorkspaceId,
} from '@ctws/contracts'
import { addDays, dayIn } from '@ctws/core'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../../platform/db/client'
import { rowsOf } from '../../../platform/db/raw'
import { scoped } from '../../../platform/db/scope'
import { instant as sqlInstant } from '../../../platform/db/time'
import { instantOf } from '../../../platform/zone'
import { events } from '../../../shell/events'
import { visibleTasks } from './scope'
import { standingEvents } from './standing'

const status = z.enum(TASK_STATUSES)

const changeRow = z.object({
  task_id: taskId,
  title: z.string(),
  project_id: projectId,
  project_name: z.string(),
  parent_id: taskId.nullable(),
  parent_title: z.string().nullable(),
  type: z.enum(['status_changed', 'stage_changed']),
  from_value: z.string().nullable(),
  to_value: z.string().nullable(),
  /** A parent's change, worked out from its children rather than made. */
  derived: z.boolean(),
  by_id: userId.nullable(),
  at: z.string(),
  status_then: status,
})
type Change = z.infer<typeof changeRow>

const closed = (s: TaskStatus) => s === 'done' || s === 'cancelled'

/** What a day's changes of one kind come to: how it found the thing and how it left it. */
function across(changes: readonly Change[]) {
  const first = changes[0]
  const last = changes.at(-1)
  if (!first || !last || first.from_value === last.to_value) return null
  return { from: first.from_value, to: last.to_value, derived: last.derived }
}

/** Each task that changed in a window of the account's days, with its changes in their order. */
async function changesIn(
  q: Queryable,
  workspaceId: WorkspaceId,
  timezone: string,
  { from, to }: { from: string; to: string },
): Promise<Change[][]> {
  const t0 = sqlInstant(instantOf(`${calendarDate.parse(from)}T00:00`, timezone))
  const t1 = sqlInstant(instantOf(`${addDays(to, 1)}T00:00`, timezone))
  const result = await q.execute(sql`
    select
      t.id as task_id, t.title, p.id as project_id, p.name as project_name,
      t.parent_id, pt.title as parent_title,
      ev.type, ev.payload ->> 'from' as from_value, ev.payload ->> 'to' as to_value,
      coalesce((ev.payload ->> 'derived')::boolean, false) as derived,
      ev.by_id,
      to_char(ev.occurred_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') as at,
      -- Where it stood when the window ended: before the first change since, else where it is now.
      coalesce((
        select later.payload ->> 'from' from events later
        where ${scoped(events, workspaceId, 'later')}
          and later.object_type = 'task' and later.object_id = t.id
          and later.type = 'status_changed' and later.occurred_at >= ${t1}
        order by later.occurred_at, later.id limit 1
      ), t.status) as status_then
    from ${standingEvents(
      workspaceId,
      sql`ev.object_id in (
        select during.object_id from events during
        where ${scoped(events, workspaceId, 'during')}
          and during.occurred_at >= ${t0} and during.occurred_at < ${t1})`,
    )} ev
    join tasks t on t.id = ev.object_id
    join projects p on p.id = t.project_id
    left join tasks pt on pt.id = t.parent_id
    where ${scoped(events, workspaceId, 'ev')}
      and ev.object_type = 'task'
      and ev.type in ('status_changed', 'stage_changed')
      and ev.occurred_at >= ${t0}
      and ev.occurred_at < ${t1}
      -- The stage a task is made at is not a move.
      and not (ev.type = 'stage_changed' and ev.occurred_at = t.created_at
        and ev.payload ->> 'from' is null)
      and ${visibleTasks(workspaceId, { task: 't', project: 'p' })}
    order by p.rank, p.id, ev.occurred_at, ev.id
  `)

  const byTask = new Map<string, Change[]>()
  for (const r of rowsOf(result, changeRow)) {
    byTask.set(r.task_id, [...(byTask.get(r.task_id) ?? []), r])
  }
  return [...byTask.values()]
}

/**
 * One day of the account's, from the change log as it stands: each task once, by how the day left
 * it (`statusChanges` has the same rule for finished and dropped). A parent whose status its
 * children decided is not a thing anybody did, save that one they closed heads them.
 */
export async function listDay(
  q: Queryable,
  workspaceId: WorkspaceId,
  timezone: string,
  day: string,
): Promise<DayResponse> {
  const report: DayResponse = { day, projects: [], moved: [], dropped: [] }
  for (const changes of await changesIn(q, workspaceId, timezone, { from: day, to: day })) {
    const last = changes.at(-1)!
    const task = { id: last.task_id, title: last.title, at: last.at }
    const where = { projectId: last.project_id, projectName: last.project_name }
    const statuses = changes.filter((c) => c.type === 'status_changed')
    // Being made so is not a move made that day.
    const statusAcross = across(statuses.filter((c) => c.from_value !== null))
    // Finished or dropped is the day's last status change, whatever the day began with.
    const left = statuses.at(-1)
    const stage = across(changes.filter((c) => c.type === 'stage_changed'))

    if (left?.to_value === 'done') {
      let group = report.projects.find((p) => p.projectId === where.projectId)
      if (!group) {
        group = { ...where, finished: [], closedParents: [] }
        report.projects.push(group)
      }
      const parent =
        last.parent_id && last.parent_title !== null
          ? { id: last.parent_id, title: last.parent_title }
          : null
      const list = left.derived ? group.closedParents : group.finished
      list.push({ ...task, at: left.at, parent })
    } else if (left?.to_value === 'cancelled') {
      if (!left.derived) report.dropped.push({ ...task, at: left.at, ...where })
    } else if (!closed(last.status_then)) {
      const made = statusAcross && !statusAcross.derived ? statusAcross : null
      if (!made && !stage) continue
      report.moved.push({
        ...task,
        ...where,
        status: last.status_then,
        fromStatus: made ? status.parse(made.from) : null,
        stage: stage ? { from: stage.from, to: stage.to } : null,
      })
    }
  }

  const newestFirst = (a: { at: string }, b: { at: string }) => b.at.localeCompare(a.at)
  for (const group of report.projects) {
    group.finished.sort(newestFirst)
    group.closedParents.sort(newestFirst)
  }
  report.moved.sort(newestFirst)
  report.dropped.sort(newestFirst)
  return report
}

/**
 * What one member of a team did in a window of their days, whoever the tasks are of. How the window
 * left a task is read from the changes of all: finished is what it left done by this person, and one
 * that somebody reopened in it is not. In the order of the projects, in each the latest first.
 */
export async function listMyWork(
  q: Queryable,
  workspaceId: WorkspaceId,
  timezone: string,
  range: { from: string; to: string },
  by: UserId,
): Promise<MyWork> {
  const tasks = await changesIn(q, workspaceId, timezone, range)
  const statusesOf = (changes: readonly Change[]) =>
    changes.filter((c) => c.type === 'status_changed')
  const closedParents = new Set(
    tasks.flatMap((changes) => {
      const left = statusesOf(changes).at(-1)
      return left?.derived && left.to_value === 'done' ? [left.task_id] : []
    }),
  )
  const places = new Map<string, number>()
  const mine = (c: Change | undefined): c is Change => c?.by_id === by && !c.derived
  const toRow = (c: Change) => ({
    id: c.task_id,
    title: c.title,
    projectId: c.project_id,
    projectName: c.project_name,
    parent:
      c.parent_id && c.parent_title !== null ? { id: c.parent_id, title: c.parent_title } : null,
    at: c.at,
    day: dayIn(new Date(c.at), timezone),
  })

  const work: MyWork = { finished: [], started: [], dropped: [], moved: [] }
  for (const changes of tasks) {
    const project = changes[0]!.project_id
    if (!places.has(project)) places.set(project, places.size)
    const statuses = statusesOf(changes)
    const start = statuses.findLast((c) => c.to_value === 'in_progress' && mine(c))
    if (start) work.started.push(toRow(start))

    const left = statuses.at(-1)
    if (left?.to_value === 'done') {
      if (!mine(left)) continue
      const row = toRow(left)
      const parentClosed = row.parent !== null && closedParents.has(row.parent.id)
      work.finished.push({ ...row, parentClosed })
    } else if (left?.to_value === 'cancelled') {
      if (mine(left)) work.dropped.push(toRow(left))
    } else if (!closed(changes[0]!.status_then)) {
      const moves = statuses.filter((c) => c.from_value !== null)
      const stages = changes.filter((c) => c.type === 'stage_changed')
      const made = mine(moves.at(-1)) ? across(moves) : null
      const stage = mine(stages.at(-1)) ? across(stages) : null
      if (!made && !stage) continue
      work.moved.push({
        ...toRow(changes.findLast(mine)!),
        status: changes[0]!.status_then,
        fromStatus: made ? status.parse(made.from) : null,
        stage: stage ? { from: stage.from, to: stage.to } : null,
      })
    }
  }

  const inPlace = (a: { projectId: string; at: string }, b: typeof a) =>
    places.get(a.projectId)! - places.get(b.projectId)! || b.at.localeCompare(a.at)
  for (const list of Object.values(work)) list.sort(inPlace)
  return work
}
