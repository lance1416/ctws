import {
  MAX_TASK_DEPTH,
  type ProjectId,
  taskId,
  type TaskId,
  type WorkspaceId,
} from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { editedAt } from '../../platform/db/time'
import {
  type End,
  type Kept,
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
  place,
  settle,
  present: async (q, workspaceId, id) => {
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

/** After the rows are in: the next one it had made, the loops its waits would close, its parent. */
async function settle(tx: Tx, ctx: Actor, what: Restoring): Promise<Told> {
  const { id, kept, zone } = what
  const ours = new Set(rowsIn(kept.rows, 'tasks').map((r) => String(r.id)))
  for (const row of rowsIn(kept.rows, 'task_dependencies')) {
    const [blockerId, blockedId] = [taskId.parse(row.blocker_id), taskId.parse(row.blocked_id)]
    // Only one that leaves these rows can have a new way round.
    if (ours.has(blockerId) && ours.has(blockedId)) continue
    if (!(await wouldCycle(tx, ctx.workspaceId, { blockedId, blockerId }))) continue
    await tx.execute(sql`
      delete from task_dependencies
      where blocker_id = ${blockerId} and blocked_id = ${blockedId}`)
  }
  const [root] = await tx
    .select()
    .from(tasks)
    .where(eq(tasks.id, taskId.parse(id)))
  const [made] = rowsIn(kept.made, 'tasks')
  const told = made ? await settleSeries(tx, ctx, root!, made, kept, zone) : {}
  await settleAncestors(tx, ctx, root!.parentId)
  return told
}

/**
 * "Delete this one" had made the next one. Untouched, that goes again, and all is as it was. One
 * somebody changed stays and has the series; the task that is back is then a plain one, unless
 * nothing of the series is open any more.
 */
async function settleSeries(
  tx: Tx,
  ctx: Actor,
  root: typeof tasks.$inferSelect,
  made: SavedRow,
  kept: Kept,
  zone: string,
): Promise<Told> {
  if (await isAsMade(tx, made, rowsIn(kept.made, 'resources'))) {
    // `today` is of no use to it: it only holds the repeat of the two against each other.
    if (await takeBackNext(tx, ctx, root, { today: '', zone })) return {}
  }
  const goesOn = await hasOpenOne(tx, ctx.workspaceId, String(made.id))
  await tx
    .update(tasks)
    .set({
      ...(goesOn ? { repeat: null } : { nextId: null }),
      updatedAt: editedAt(ctx.now, tasks.updatedAt),
    })
    .where(eq(tasks.id, root.id))
  return goesOn ? { repeatsNoMore: true } : {}
}

/** Whether the next one is as it was made, in what its log does not say: its values, its links. */
async function isAsMade(tx: Tx, made: SavedRow, links: readonly SavedRow[]): Promise<boolean> {
  const [found] = rowsOf(
    await tx.execute(sql`
      select to_jsonb(t) - 'updated_at' = ${JSON.stringify(made)}::jsonb - 'updated_at'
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
      .select({ status: tasks.status, nextId: tasks.nextId })
      .from(tasks)
      .where(within(scoped(tasks, workspaceId), eq(tasks.id, at as TaskId)))
    if (row && row.status !== 'done' && row.status !== 'cancelled') return true
    at = row ? row.nextId : await nextOfDeleted(tx, workspaceId, at)
  }
  return false
}

/** The one that came after a deleted occurrence, as its copy says. */
async function nextOfDeleted(tx: Tx, workspaceId: WorkspaceId, id: string): Promise<string | null> {
  const [row] = rowsOf(
    await tx.execute(sql`
      select r ->> 'next_id' as "nextId"
      from tombstones t join deletions d on d.id = t.deletion_id,
        jsonb_array_elements(d.kept -> 'rows') g, jsonb_array_elements(g -> 'rows') r
      where t.object_type = 'task' and t.object_id = ${id} and t.workspace_id = ${workspaceId}
        and g ->> 'table' = 'tasks' and r ->> 'id' = ${id}`),
    z.object({ nextId: z.string().nullable() }),
  )
  return row?.nextId ?? null
}
