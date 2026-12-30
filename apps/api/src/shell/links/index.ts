/** What modules may use of the registry of things: how they name their own for the shell. */
export {
  countWhere,
  deepText,
  matching,
  matchingOr,
  matchingWith,
  wanted,
  withAlso,
  type Coming,
  type Exchange,
  type Linkable,
  type NextAt,
  type TurnIn,
  type Whom,
} from './linkable'
export { excerptFor } from './excerpt'
export { idsOf } from './read'
export { lastAbout, nextAbout, standingOf, touchSides } from './next'

// For the app, which builds the registry from every module's linkable.
export { linkRegistry, type LinkRegistry } from './registry'
export { linkRoutes } from './routes'
