/** What modules may use of projects. The table stays inside: a module reads it through these. */
export {
  assertProjectsVisible,
  getProject,
  inboxId,
  inLiveProject,
  inProject,
  projectGone,
  projectPresent,
  projectNameSql,
  projectScope,
  unarchivedProjects,
} from './queries'
export { type GoesWithProject, gravesOf, type ProjectGraves, unfiled } from './service'
export { getStage, stagesOf } from './stages'
export { projectKeys, stageKeys } from './tables'

// For the app.
export { projectConnections } from './connections'
export { projectLinkable } from './linkable'
export { projectRestorable } from './restorable'
export { projectRoutes } from './routes'
