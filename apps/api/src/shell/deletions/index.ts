/** What a module uses to have its things brought back: see the README beside this. */
export { OwnerDeletedError, OwnerGoneError, SeriesChangedError } from './errors'
export { type Changing, filesDue, keep, type RowsOf } from './keep'
export { type Change, rowsIn, type SavedRow } from './kept'
export { bringBackWaiting } from './rows'
export { handChanges, inACopy, type Waiting } from './waits'
export type { Restorable, Restoring, Told } from './kinds'
export type { End } from './things'

// For the app.
export { sweepDeletions } from './forget'
export { deletionRoutes } from './routes'
