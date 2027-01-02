import {
  type CreateProjectBody,
  projectColors,
  type UpdateProjectBody,
  type ProjectId,
  projectId,
  type WorkspaceId,
  type DeletedResponse,
} from '@ctws/contracts'
import { newId } from '../../platform/db/ids'
import { initialsOf, leastUsedColor, rankBetween } from '@ctws/core'
import { desc, eq, sql } from 'drizzle-orm'
import type { PgUpdateSetSource } from 'drizzle-orm/pg-core'
import { eventLog } from '../events'
import { madeBefore } from '../made'
import { assertStill, inTheLog, isOfField, replacedBy } from '../members'
import { bury, type Grave } from '../tombstones'
import type { Db, Queryable, Tx } from '../../platform/db/client'
import { type Actor, type Moment, scoped } from '../../platform/db/scope'
import type { Changing, RowsOf } from '../deletions'
import { lockDeletions, lockMessages } from '../../platform/db/locks'
import { instant } from '../../platform/db/time'
import { InboxProtectedError } from './errors'
import { lockProject } from './queries'
import { projects, type Project } from './tables'

/** The quick-capture destination, one per workspace. */
const INBOX_NAME = 'Inbox'

/** Created with the workspace, so capture never has to create it on the fly. */
export async function createInbox(tx: Queryable, { workspaceId, now }: Moment): Promise<void> {
  await tx.insert(projects).values({
    createdAt: now,
    id: newId(projectId),
    workspaceId,
    name: INBOX_NAME,
    initials: initialsOf(INBOX_NAME),
    rank: rankBetween(null, null),
    color: projectColors[0],
    isInbox: true,
  })
}

/** Appends a project after the last one; archived projects count for rank and colour. */
export async function createProject(
  db: Db,
  ctx: Actor,
  input: CreateProjectBody,
): Promise<Project> {
  const { workspaceId, now } = ctx
  return db.transaction(async (tx) => {
    const id = input.id ?? newId(projectId)
    const named = { type: 'project', id: input.id, entity: 'Project' } as const
    if (await madeBefore(tx, ctx, projects, named)) {
      return lockProject(tx, workspaceId, id)
    }
    const [last] = await tx
      .select({ rank: projects.rank })
      .from(projects)
      .where(scoped(projects, workspaceId))
      .orderBy(desc(projects.rank), desc(projects.id))
      .limit(1)
    const taken = await tx
      .select({ color: projects.color })
      .from(projects)
      .where(scoped(projects, workspaceId))

    const [row] = await tx
      .insert(projects)
      .values({
        id,
        workspaceId,
        name: input.name,
        color: input.color ?? leastUsedColor(taken.map((t) => t.color)),
        initials: input.initials ?? initialsOf(input.name),
        rank: rankBetween(last?.rank ?? null, null),
        createdAt: now,
      })
      .returning()
    await eventLog(tx, ctx).append({ type: 'project', id: row!.id }, 'created', {
      to: { name: input.name },
    })
    return row!
  })
}

export async function updateProject(
  db: Db,
  ctx: Actor,
  id: ProjectId,
  patch: UpdateProjectBody,
): Promise<{ project: Project; replaced?: Partial<UpdateProjectBody> }> {
  const { workspaceId, now } = ctx
  return db.transaction(async (tx) => {
    const existing = await lockProject(tx, workspaceId, id)
    const was = { ...existing, archived: existing.archivedAt !== null }
    const replaced = replacedBy(ctx, patch, was)
    if (patch.ifStill)
      await assertStill(
        tx,
        ctx,
        {
          ifStill: patch.ifStill,
          next: patch,
          now: was,
        },
        inTheLog(tx, ctx, { type: 'project', id }, isOfField, null),
      )
    // An archived inbox would drop out of the list capture reads; renaming it is fine.
    if (patch.archived === true && existing.isInbox) throw new InboxProtectedError()

    const set: PgUpdateSetSource<typeof projects> = {}
    if (patch.name !== undefined) set.name = patch.name
    if (patch.color !== undefined) set.color = patch.color
    if (patch.initials !== undefined) set.initials = patch.initials
    if (patch.purpose !== undefined) set.purpose = patch.purpose
    if (patch.endDate !== undefined) set.endDate = patch.endDate
    // Re-archiving keeps the original timestamp.
    if (patch.archived === true)
      set.archivedAt = sql`coalesce(${projects.archivedAt}, ${instant(now)})`
    if (patch.archived === false) set.archivedAt = null
    if (Object.keys(set).length === 0) return { project: existing, ...replaced }

    const [row] = await tx.update(projects).set(set).where(eq(projects.id, id)).returning()
    const log = eventLog(tx, ctx)
    for (const field of ['name', 'color', 'initials', 'purpose', 'endDate'] as const) {
      if (patch[field] !== undefined && patch[field] !== existing[field]) {
        await log.append({ type: 'project', id }, 'field_changed', {
          field,
          from: existing[field],
          to: patch[field],
        })
      }
    }
    if (patch.archived !== undefined && patch.archived !== was.archived) {
      await log.append({ type: 'project', id }, 'field_changed', {
        field: 'archived',
        from: was.archived,
        to: patch.archived,
      })
    }
    return { project: row!, ...replaced }
  })
}

export type ProjectGraves = (
  tx: Tx,
  workspaceId: WorkspaceId,
  projectId: ProjectId,
) => Promise<Grave[]>

/**
 * What of a module goes with a project, or stays and loses it: the tombstones of its things, and
 * the rows to copy. The shell cannot read a module's table.
 */
export type GoesWithProject = {
  /** Holds off what would file its things elsewhere while they are read, copied and deleted. */
  lock?: (tx: Tx, workspaceId: WorkspaceId) => Promise<void>
  graves?: ProjectGraves
  rows?: (projectId: ProjectId) => readonly RowsOf[]
  changed?: (projectId: ProjectId) => readonly Changing[]
}

/** The tombstones of all that goes with a project. */
export const gravesOf =
  (parts: readonly GoesWithProject[]): ProjectGraves =>
  async (tx, workspaceId, id) => {
    const all: Grave[] = []
    for (const part of parts) all.push(...((await part.graves?.(tx, workspaceId, id)) ?? []))
    return all
  }

/** Things of `table` that are filed in a project by its `project_id`, and stay without one. */
export const unfiled = (table: string): GoesWithProject => ({
  changed: (id) => [{ table, where: sql`t.project_id = ${id}`, now: { project_id: null } }],
})

/**
 * Deletes a project and every task in it: a tombstone each, then the rows go. What was filed in it
 * from other modules (meetings, reading, people, messages) stays, unfiled, by their foreign keys.
 */
export async function deleteProject(
  db: Db,
  ctx: Actor,
  id: ProjectId,
  parts: readonly GoesWithProject[],
): Promise<DeletedResponse['undo']> {
  const { workspaceId } = ctx
  return db.transaction(async (tx) => {
    await lockDeletions(tx, workspaceId)
    // It unfiles messages, so no write to a message may be half done meanwhile.
    await lockMessages(tx, workspaceId)
    // Before the project's row, as a write to one of its things takes them.
    for (const part of parts) await part.lock?.(tx, workspaceId)
    const existing = await lockProject(tx, workspaceId, id)
    if (existing.isInbox) throw new InboxProtectedError()
    const gone = await gravesOf(parts)(tx, workspaceId, id)
    const { name, color, initials } = existing
    const undo = await bury(tx, ctx, [...gone, { type: 'project', id, title: name }], {
      type: 'project',
      id,
      title: name,
      facts: {
        square: { color, initials },
        tasks: gone.filter((g) => g.type === 'task').length,
      },
      rows: [
        { table: 'projects', where: sql`t.id = ${id}` },
        { table: 'project_stages', where: sql`t.project_id = ${id}` },
        { table: 'project_lines', where: sql`t.project_id = ${id}` },
        ...parts.flatMap((p) => p.rows?.(id) ?? []),
      ],
      changed: parts.flatMap((p) => p.changed?.(id) ?? []),
    })
    await tx.execute(sql`delete from tasks where project_id = ${id}`)
    await tx.delete(projects).where(eq(projects.id, id))
    return undo
  })
}
