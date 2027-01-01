import type { ProjectId } from '@ctws/contracts'
import { asc, inArray, sql } from 'drizzle-orm'
import { scoped, within } from '../../platform/db/scope'
import { type ConnectionSource, named } from '../connections/source'
import { projects } from './tables'

/** A project holds nothing itself: what is in it says so. */
export const projectConnections: ConnectionSource = {
  edges: async () => [],
  order: async (q, workspaceId, ids) =>
    (
      await q
        .select({ id: projects.id })
        .from(projects)
        .where(within(scoped(projects, workspaceId), inArray(projects.id, [...ids] as ProjectId[])))
        .orderBy(sql`${projects.archivedAt} is not null`, asc(projects.rank), asc(projects.id))
    ).map((r) => r.id),
  async rows(registry, q, reader, ids) {
    const { workspaceId } = reader
    const [things, found] = await Promise.all([
      named(registry, q, reader, 'project', ids),
      q
        .select()
        .from(projects)
        .where(
          within(scoped(projects, workspaceId), inArray(projects.id, [...ids] as ProjectId[])),
        ),
    ])
    return things.flatMap((t) => {
      const p = found.find((f) => f.id === t.id)
      if (!p) return []
      const { color, initials, archivedAt, isInbox } = p
      return [{ ...t, color, initials, archived: archivedAt !== null, isInbox, stage: null }]
    })
  },
}
