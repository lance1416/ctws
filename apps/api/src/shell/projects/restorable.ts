import { projectId } from '@ctws/contracts'
import { lockMessages } from '../../platform/db/locks'
import type { Restorable } from '../deletions'
import { projectPresent } from './queries'

/**
 * How a deleted project comes back, with its tasks. What was filed in it is filed there again,
 * unless it has another project now.
 */
export const projectRestorable: Restorable = {
  type: 'project',
  lock: lockMessages,
  present: async (q, { workspaceId }, id) => {
    const project = await projectPresent(q, workspaceId, projectId.parse(id))
    return project && { title: project.name, in: null, archived: project.archived }
  },
}
