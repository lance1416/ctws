import { type WorkspaceId, type ProjectId } from '@ctws/contracts'
import { asc, desc, eq, inArray, isNotNull, isNull, sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn } from 'drizzle-orm/pg-core'
import type { Told } from '../deletions'
import type { Queryable, Tx } from '../../platform/db/client'
import { type Scope, scoped, scopedRow, within } from '../../platform/db/scope'
import type { ProjectColumns } from '../module'
import { projects, type Project } from './tables'
import { type Page, type PageAsked, pageOf, spanOf } from '../../platform/db/page'
import { NotFound } from '../../platform/errors'

/** `desc` on a boolean puts true first. */
const LIST_ORDER = [desc(projects.isInbox), asc(projects.rank), asc(projects.id)]

/** The project where things are that have none of their own. */
export async function inboxId(q: Queryable, workspaceId: WorkspaceId): Promise<ProjectId> {
  const [row] = await q
    .select({ id: projects.id })
    .from(projects)
    .where(within(scoped(projects, workspaceId), eq(projects.isInbox, true)))
  if (!row) throw new NotFound('Project')
  return row.id
}

/**
 * A module's raw SQL that joins the relation `projects` under `alias` confines it with this. What
 * it may read there is `id`, `name`, `rank`, `archived_at` and `is_inbox`.
 */
export const projectScope = (workspaceId: WorkspaceId, alias: string): Scope =>
  scoped(projects, workspaceId, alias)

/**
 * The name of the live project a column names, for a module's own `project_id`; null when the
 * project is gone. Correlated, so it reads as one more column of the module's row.
 */
export const projectNameSql = (projectId: AnyPgColumn | SQL): SQL<string | null> =>
  sql<string | null>`(
    select p.name from projects p where p.id = ${projectId} and p.deleted_at is null
  )`

/** The project that `projectId` names is live in this workspace, for a query that does not join it. */
export const inLiveProject = (workspaceId: WorkspaceId, projectId: SQL): Scope =>
  scopedRow(projects, workspaceId, projectId)

/** The live, unarchived projects in list order: inbox first, then the person's own order. */
export async function unarchivedProjects(
  q: Queryable,
  workspaceId: WorkspaceId,
): Promise<Pick<Project, 'id' | 'name' | 'initials' | 'color' | 'isInbox'>[]> {
  const { id, name, initials, color, isInbox } = projects
  return q
    .select({ id, name, initials, color, isInbox })
    .from(projects)
    .where(within(scoped(projects, workspaceId), isNull(projects.archivedAt)))
    .orderBy(...LIST_ORDER)
}

/**
 * Every id names a live project in this workspace, or none is used. A foreign id reads as not
 * found, never as a refusal that confirms it exists. For a write that files something in them: the
 * projects are held until its transaction ends, and a delete under way is waited for.
 */
export async function assertProjectsVisible(
  tx: Tx,
  workspaceId: WorkspaceId,
  ids: readonly ProjectId[],
): Promise<void> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return
  const rows = await tx
    .select({ id: projects.id })
    .from(projects)
    .where(within(scoped(projects, workspaceId), inArray(projects.id, unique)))
    .for('key share')
  if (rows.length !== unique.length) throw new NotFound('Project')
}

/** One live project in this workspace. Missing, deleted and foreign ids all read as not found. */
export async function getProject(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: ProjectId,
): Promise<Project> {
  const [row] = await q
    .select()
    .from(projects)
    .where(within(scoped(projects, workspaceId), eq(projects.id, id)))
  if (!row) throw new NotFound('Project')
  return row
}

/** What a thing in a project says of it, or null when the project is gone. */
export async function projectPresent(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: ProjectId,
): Promise<{ name: string; archived: boolean } | null> {
  const [row] = await q
    .select({ name: projects.name, archivedAt: projects.archivedAt })
    .from(projects)
    .where(within(scoped(projects, workspaceId), eq(projects.id, id)))
  return row ? { name: row.name, archived: row.archivedAt !== null } : null
}

/** The place of a thing that is filed in a project or in none. */
export async function inProject(q: Queryable, workspaceId: WorkspaceId, id: ProjectId | null) {
  const project = id && (await projectPresent(q, workspaceId, id))
  if (!project) return { in: null, archived: false }
  return { in: { type: 'project' as const, id, title: project.name }, archived: project.archived }
}

/** For the restore of such a thing: whether its project is gone. */
export async function projectGone(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: unknown,
): Promise<Told> {
  if (id === null || (await projectPresent(q, workspaceId, id as ProjectId))) return {}
  return { elsewhere: { why: 'gone', lost: 'project' } }
}

/** `getProject`, with the row locked for the rest of the transaction. */
export async function lockProject(
  tx: Tx,
  workspaceId: WorkspaceId,
  id: ProjectId,
): Promise<Project> {
  const [row] = await tx
    .select()
    .from(projects)
    .where(within(scoped(projects, workspaceId), eq(projects.id, id)))
    .for('update')
  if (!row) throw new NotFound('Project')
  return row
}

/** A project and the columns modules add to it. */
export type ProjectRow = {
  project: Project
  columns: Record<string, number>
  latestLine: { week: string; line: string } | null
}

/** The latest week's line, read with the project: one row from its own key's end. */
const latestLine = sql<{ week: string; line: string } | null>`(
  select json_build_object('week', l.week, 'line', l.line) from project_lines l
  where l.project_id = ${projects.id} order by l.week desc limit 1)`

/** One project, archived or not, with the columns modules add to it. */
export async function getProjectRow(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: ProjectId,
  columns: ProjectColumns,
): Promise<ProjectRow> {
  const [row] = await q
    .select({ project: projects, columns, latestLine })
    .from(projects)
    .where(within(scoped(projects, workspaceId), eq(projects.id, id)))
  if (!row) throw new NotFound('Project')
  return row
}

/** Inbox first, then the person's own order; archived projects only when asked for. */
export async function listProjects(
  q: Queryable,
  workspaceId: WorkspaceId,
  opts: { archived: boolean },
  columns: ProjectColumns,
  asked: PageAsked,
): Promise<Page<ProjectRow>> {
  const span = spanOf(asked)
  const rows = await q
    .select({ project: projects, columns, latestLine })
    .from(projects)
    .where(
      within(
        scoped(projects, workspaceId),
        opts.archived ? isNotNull(projects.archivedAt) : isNull(projects.archivedAt),
      ),
    )
    .orderBy(...LIST_ORDER)
    .limit(span.limit)
    .offset(span.offset)
  const { rows: page, ...info } = pageOf(rows, asked)
  return { rows: page, ...info }
}
