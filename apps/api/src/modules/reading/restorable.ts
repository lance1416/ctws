import { readingId } from '@ctws/contracts'
import { eq } from 'drizzle-orm'
import { scoped, within } from '../../platform/db/scope'
import { type Restorable, rowsIn } from '../../shell/deletions'
import { inProject, projectGone } from '../../shell/projects'
import { readingItems } from './tables'

export const readingRestorable: Restorable = {
  type: 'reading',
  place: (tx, { workspaceId }, { kept }) =>
    projectGone(tx, workspaceId, rowsIn(kept.rows, 'reading_items')[0]!.project_id),
  present: async (q, { workspaceId }, id) => {
    const [row] = await q
      .select()
      .from(readingItems)
      .where(within(scoped(readingItems, workspaceId), eq(readingItems.id, readingId.parse(id))))
    if (!row) return null
    return {
      title: row.title ?? row.fetchedTitle ?? row.url ?? '',
      ...(await inProject(q, workspaceId, row.projectId)),
    }
  },
}
