/**
 * What modules may use of relations: keeping the mentions in a text field in step with it,
 * copying the ones made by hand, and what many of their things are related to, of one kind.
 */
export { relatedAmong } from './read'
export { copyRelations, foldRelations, moveByHand, moveLaterLinks, syncMentions } from './store'

// For the app.
export { connectOldMentions } from './old'
export { relationRoutes } from './routes'
export { mentionSource, relatedStageChanges } from './timeline'
