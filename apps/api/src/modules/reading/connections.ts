import {
  FINISHED_READING_STATUSES,
  type PersonId,
  type ProjectId,
  type ReadingId,
} from '@ctws/contracts'
import { desc, eq, inArray, or, sql } from 'drizzle-orm'
import { scoped, within } from '../../platform/db/scope'
import { sqlValues } from '../../platform/db/sql'
import {
  byField,
  type ConnectionFieldSource,
  type ConnectionSource,
  named,
} from '../../shell/connections'
import { updateReadingItem } from './service'
import { readingItems } from './tables'

const held = (
  field: 'project' | 'recommended',
  column: typeof readingItems.projectId | typeof readingItems.recommendedBy,
  set: (id: string | null) => Parameters<typeof updateReadingItem>[4],
): ConnectionFieldSource => ({
  field,
  holder: 'reading',
  values: [field === 'project' ? 'project' : 'person'],
  one: true,
  connects: true,
  held: async (q, workspaceId, ids) =>
    (
      await q
        .select({ holder: readingItems.id, value: column })
        .from(readingItems)
        .where(
          within(
            scoped(readingItems, workspaceId),
            inArray(readingItems.id, [...ids] as ReadingId[]),
          ),
        )
    ).flatMap(({ holder, value }) => (value ? [{ holder, value }] : [])),
  put: async (tx, { registry, ctx }, holder, value) => {
    await updateReadingItem(registry, tx, ctx, holder as ReadingId, set(value.id))
  },
  take: async (tx, { registry, ctx }, holder) => {
    await updateReadingItem(registry, tx, ctx, holder as ReadingId, set(null))
    return {}
  },
})

export const readingConnections: ConnectionSource = {
  async edges(q, workspaceId, { type, ids }) {
    if (type !== 'reading' && type !== 'project' && type !== 'person') return []
    const rows = await q
      .select({
        id: readingItems.id,
        project: readingItems.projectId,
        by: readingItems.recommendedBy,
      })
      .from(readingItems)
      .where(
        within(
          scoped(readingItems, workspaceId),
          type === 'reading'
            ? inArray(readingItems.id, [...ids] as ReadingId[])
            : or(
                ...ids.map((id) =>
                  type === 'project'
                    ? eq(readingItems.projectId, id as ProjectId)
                    : eq(readingItems.recommendedBy, id as PersonId),
                ),
              ),
        ),
      )
    if (type !== 'reading') {
      const reason = byField(type === 'project' ? 'project' : 'recommended')
      return rows.map((r) => ({ type: 'reading', id: r.id, reason }))
    }
    return rows.flatMap((r) => [
      ...(r.project
        ? [{ type: 'project' as const, id: r.project, reason: byField('project') }]
        : []),
      ...(r.by ? [{ type: 'person' as const, id: r.by, reason: byField('recommended') }] : []),
    ])
  },
  // What is still to read first, then the newest.
  order: async (q, workspaceId, ids) =>
    (
      await q
        .select({ id: readingItems.id })
        .from(readingItems)
        .where(
          within(
            scoped(readingItems, workspaceId),
            inArray(readingItems.id, [...ids] as ReadingId[]),
          ),
        )
        .orderBy(
          sql`${readingItems.status} in (${sqlValues(FINISHED_READING_STATUSES)})`,
          desc(readingItems.createdAt),
          desc(readingItems.id),
        )
    ).map((r) => r.id),
  rows: (registry, q, workspaceId, ids) => named(registry, q, workspaceId, 'reading', ids),
  fields: [
    held('project', readingItems.projectId, (id) => ({ projectId: id as ProjectId | null })),
    held('recommended', readingItems.recommendedBy, (id) => ({
      recommendedById: id as PersonId | null,
    })),
  ],
}
