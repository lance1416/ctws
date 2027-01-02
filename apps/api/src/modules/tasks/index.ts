import { OPEN_TASKS_COLUMN, PARENT_TASKS_COLUMN, type TaskId } from '@ctws/contracts'
import { textSourceOf } from '../../shell/unlinked'
import { taskLog } from './log'
import { tasks } from './tables'
import { fixedModule } from '../../shell/module'
import { taskConnections } from './connections'
import { taskHub } from './hub'
import { taskLinkable } from './linkable'
import { openTaskCountSql, parentTaskCountSql } from './queries'
import { taskRestorable } from './restorable'
import { taskRoutes } from './routes'
import { goesWithProject } from './service'

export const tasksModule = fixedModule({
  id: 'tasks',
  routes: taskRoutes,
  linkable: taskLinkable,
  connections: taskConnections,
  projectColumns: {
    [OPEN_TASKS_COLUMN]: openTaskCountSql(),
    [PARENT_TASKS_COLUMN]: parentTaskCountSql(),
  },
  goesWithProject,
  hub: taskHub,
  restorables: () => [taskRestorable],
  texts: textSourceOf({
    type: 'task',
    table: tasks,
    id: tasks.id,
    workspace: tasks.workspaceId,
    text: tasks.notes,
    created: tasks.createdAt,
    field: 'notes',
    deleted: tasks.deletedAt,
    updated: tasks.updatedAt,
    changedBy: { id: tasks.changedById, at: tasks.changedByAt },
    log: (tx, ctx, id, was, next) =>
      taskLog(tx, ctx).append(id as TaskId, 'notes_changed', { from: was, to: next }),
  }),
})
