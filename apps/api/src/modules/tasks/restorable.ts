import { MAX_TASK_DEPTH, type ProjectId, taskId, type WorkspaceId } from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { editedAt } from '../../platform/db/time'
import {
  type End,
  type Restorable,
  type Restoring,
  rowsIn,
  type SavedRow,
  type Told,
} from '../../shell/deletions'
import { inboxId, projectPresent, stagesOf } from '../../shell/projects'
import { becomeParent, settleAncestors, takeBackNext, wouldCycle } from './service'
import { tasks } from './tables'
import { depthOf, lockTaskTree } from './tree'

/** How a deleted task comes back, with all that was under it. */
export const taskRestorable: Restorable = {
  type: 'task',
  lock: lockTaskTree,
  links: {
    task_dependencies: (row) => [task(row.blocker_id), task(row.blocked_id)],
  },
  checkLinks,
  place,
  settle,
  present: async (q, { workspaceId }, id) => {
    const [row] = await q
      .select({ title: tasks.title, projectId: tasks.projectId, parentId: tasks.parentId })
      .from(tasks)
      .where(within(scoped(tasks, workspaceId), eq(tasks.id, taskId.parse(id))))
    if (!row) return null
    const project = await projectPresent(q, workspaceId, row.projectId)
    if (!project) return null
    const [parent] = row.parentId
      ? await q.select({ title: tasks.title }).from(tasks).where(eq(tasks.id, row.parentId))
      : []
    return {
      title: row.title,
      in: parent
        ? { type: 'task', id: row.parentId!, title: parent.title }
        : { type: 'project', id: row.projectId, title: project.name },
      archived: project.archived,
    }
  },
}

const task = (id: unknown): End => ({ type: 'task', id: String(id) })

/** How many levels these rows are, the first one included. */
function heightOf(rows: readonly SavedRow[], rootId: string): number {
  let level = [rootId]
  let height = 0
  while (level.length > 0) {
    height += 1
    const above = new Set(level)
    level = rows.filter((r) => above.has(String(r.parent_id))).map((r) => String(r.id))
  }
  return height
}

/**
 * Where it goes: under its parent, wherever that is now; without it directly in its project; and
 * without its project too in the Inbox. A parent that can have no subtask now is left alone.
 */
async function place(tx: Tx, ctx: Actor, { id, kept }: Restoring): Promise<Told> {
  const { workspaceId } = ctx
  const rows = rowsIn(kept.rows, 'tasks')
  const root = rows.find((r) => r.id === id)!
  const wasIn = root.project_id as ProjectId
  const [parent] = root.parent_id
    ? await tx
        .select()
        .from(tasks)
        .where(within(scoped(tasks, workspaceId), eq(tasks.id, taskId.parse(root.parent_id))))
        .for('update')
    : []
  const hasRoom =
    parent !== undefined &&
    parent.repeat === null &&
    (await depthOf(tx, parent.id)) + heightOf(rows, id) <= MAX_TASK_DEPTH

  let told: Told = {}
  let projectId: ProjectId
  if (hasRoom) {
    projectId = parent.projectId
    const day = await becomeParent(tx, ctx, parent)
    // As a first subtask made here would: a parent has no planned day of its own.
    if (day !== null && rows.length === 1 && root.scheduled_on === null) root.scheduled_on = day
  } else {
    const project = await projectPresent(tx, workspaceId, wasIn)
    if (parent) told = { elsewhere: { why: 'no_subtasks', lost: null } }
    else if (root.parent_id) told = { elsewhere: { why: 'gone', lost: 'task' } }
    root.parent_id = null
    if (project) projectId = wasIn
    else if (parent) projectId = parent.projectId
    else {
      projectId = await inboxId(tx, workspaceId)
      told = { elsewhere: { why: 'gone', lost: 'project' } }
    }
  }

  const has = (await stagesOf(tx, workspaceId, [projectId])).get(projectId) ?? []
  const stages = new Set(has.map((s) => String(s.id)))
  for (const row of rows) {
    row.project_id = projectId
    if (row.stage_id === null || stages.has(String(row.stage_id))) continue
    row.stage_id = null
    row.stage_since = null
  }
  return told
}

/** A wait made since stands: one that would close a loop with it does not come back. */
async function checkLinks(tx: Tx, ctx: Actor, { kept, isOurs }: Restoring): Promise<void> {
  for (const row of rowsIn(kept.rows, 'task_dependencies')) {
    const [blockerId, blockedId] = [taskId.parse(row.blocker_id), taskId.parse(row.blocked_id)]
    // Only one that leaves these rows can have a new way round.
    if (isOurs(task(blockerId)) && isOurs(task(blockedId))) continue
    if (!(await wouldCycle(tx, ctx.workspaceId, { blockedId, blockerId }))) continue
    await tx.execute(sql`
      delete from task_dependencies
      where blocker_id = ${blockerId} and blocked_id = ${blockedId}`)
  }
}

/** After the rows are in: its series, and its parent. */
async function settle(tx: Tx, ctx: Actor, what: Restoring): Promise<Told> {
  const [root] = await tx
    .select()
    .from(tasks)
    .where(eq(tasks.id, taskId.parse(what.id)))
  const told = root!.repeat ? await settleSeries(tx, ctx, root!, what) : {}
  await settleAncestors(tx, ctx, root!.parentId)
  return told
}

/**
 * A series has one open occurrence. "Delete this one" had made the next: untouched, that goes
 * again, and all is as it was. Where another goes on, that one or one the occurrence before made
 * in its place, it has the series, and the task that is back is a plain one.
 */
async function settleSeries(
  tx: Tx,
  ctx: Actor,
  root: typeof tasks.$inferSelect,
  { kept }: Restoring,
): Promise<Told> {
  const { workspaceId } = ctx
  const [made] = rowsIn(kept.made, 'tasks')
  const isUndone =
    made !== undefined &&
    (await isAsMade(tx, made, rowsIn(kept.made, 'resources'))) &&
    // `today` is of no use to it: it only holds the repeat of the two against each other.
    (await takeBackNext(tx, ctx, root, { today: '', zone: ctx.zone }))
  const others = made && !isUndone ? [String(made.id)] : []
  for (const { table, id, was } of kept.changed) {
    if (table !== 'tasks' || was.next_id !== root.id) continue
    const next = await nextOf(tx, workspaceId, id)
    if (next !== null && next !== root.id) others.push(next)
  }
  let goesOn = false
  for (const id of others) goesOn ||= await hasOpenOne(tx, workspaceId, id)
  // The next one made is gone, and it makes its own again.
  const isFirst = made !== undefined && !isUndone && !goesOn
  if (!goesOn && !isFirst) return {}
  await tx
    .update(tasks)
    .set({
      ...(goesOn ? { repeat: null } : { nextId: null }),
      updatedAt: editedAt(ctx.now, tasks.updatedAt),
    })
    .where(eq(tasks.id, root.id))
  return goesOn ? { repeatsNoMore: true } : {}
}

/**
 * Whether the next one is as it was made, in what its log does not say: its values, its links. A
 * column that came since is not held against it, nor that someone it named is gone, from the
 * instance or from the team: what somebody changed is in the values, or in the log.
 */
async function isAsMade(tx: Tx, made: SavedRow, links: readonly SavedRow[]): Promise<boolean> {
  const [found] = rowsOf(
    await tx.execute(sql`
      select to_jsonb(t) @> (${JSON.stringify(made)}::jsonb
          - array['updated_at', 'made_by_id', 'changed_by_id', 'changed_by_at', 'assignee_id',
            'assigned_by_id', 'assignee_seen_at', 'completed_by_id'])
        and not exists (
          (select r.url, r.name, r.rank from resources r
           where r.owner_type = 'task' and r.owner_id = t.id
           except all
           select s.url, s.name, s.rank
           from jsonb_populate_recordset(null::resources, ${JSON.stringify(links)}::jsonb) s))
        and (select count(*) from resources r where r.owner_type = 'task' and r.owner_id = t.id)
          = ${links.length} as same
      from tasks t where t.id = ${String(made.id)}`),
    z.object({ same: z.boolean() }),
  )
  return found?.same ?? false
}

/** How far a series is followed: a repeat makes at most one a day. */
const MOST = 1000

/** Whether an occurrence of the series from `from` on is there and open. */
async function hasOpenOne(tx: Tx, workspaceId: WorkspaceId, from: string): Promise<boolean> {
  let at: string | null = from
  for (let i = 0; at !== null && i < MOST; i++) {
    const [row] = await tx
      .select({ status: tasks.status })
      .from(tasks)
      .where(within(scoped(tasks, workspaceId), eq(tasks.id, taskId.parse(at))))
    if (row && row.status !== 'done' && row.status !== 'cancelled') return true
    at = await nextOf(tx, workspaceId, at)
  }
  return false
}

/** The one that came after an occurrence, or after a deleted one as its copy says. */
async function nextOf(tx: Tx, workspaceId: WorkspaceId, id: string): Promise<string | null> {
  const [row] = await tx
    .select({ nextId: tasks.nextId })
    .from(tasks)
    .where(within(scoped(tasks, workspaceId), eq(tasks.id, taskId.parse(id))))
  if (row) return row.nextId
  const [copy] = rowsOf(
    await tx.execute(sql`
      select r ->> 'next_id' as "nextId"
      from tombstones t join deletions d on d.id = t.deletion_id,
        jsonb_array_elements(d.kept -> 'rows') g, jsonb_array_elements(g -> 'rows') r
      where t.object_type = 'task' and t.object_id = ${id} and t.workspace_id = ${workspaceId}
        and g ->> 'table' = 'tasks' and r ->> 'id' = ${id}`),
    z.object({ nextId: z.string().nullable() }),
  )
  return copy?.nextId ?? null
}
