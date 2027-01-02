/** What a module uses to have its things brought back: see the README beside this. */
export {
  OwnerDeletedError,
  OwnerGoneError,
  RestoreExpiredError,
  SeriesChangedError,
} from './errors'
export { type Changing, type Entry, filesDue, keep, type RowsOf } from './keep'
export { type Change, rowsIn, type SavedRow, takeOwnChanges } from './kept'
export { bringBackWaiting } from './rows'
export { handChanges, inACopy, wentWith } from './waits'
export type { Present, Restorable, Restoring, Told } from './kinds'
export { type End, keyOf, tableOf, whichAreThere } from './things'

// For the app.
export { sweepDeletions } from './forget'
export { deletionRoutes } from './routes'
