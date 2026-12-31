import type { DeletedKind, RestoredResponse, WorkspaceId } from '@ctws/contracts'
import type { Queryable, Tx } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'
import type { Change, Kept, SavedRow } from './kept'
import type { End } from './things'

/** What a kind has to say of a thing that is back: only what is not as it was. */
export type Told = Partial<
  Pick<
    RestoredResponse,
    'elsewhere' | 'renamedFrom' | 'repeatsNoMore' | 'seriesStays' | 'leftElsewhere'
  >
>

/** A thing as it is now. */
export type Present = Pick<RestoredResponse, 'title' | 'in' | 'archived'>

/** One restore: the entry's own thing, and its copy as the database of now would have it. */
export type Restoring = {
  id: string
  kept: Kept
  zone: string
  /** Whether a thing is one of those that come back here. */
  isOurs: (thing: End) => boolean
}

/**
 * The same once the rows are in, with the changes that were not set back, since somebody changed
 * that again, and with what `place` told.
 */
type Restored = Restoring & { stayed: readonly Change[]; told: Told }

/** How a kind comes back. The shell does what is the same for all; see the README beside this. */
export type Restorable = {
  type: DeletedKind
  /**
   * The locks its own writes take. Called after that of the deletions and before any row's, also
   * when its things come back with one of another kind.
   */
  lock?: (tx: Tx, workspaceId: WorkspaceId) => Promise<void>
  /**
   * Its tables whose rows join two things. One whose other end is deleted too is handed to that
   * thing's copy, so such rows can be in the copy of any kind.
   */
  links?: Readonly<Record<string, (row: SavedRow) => readonly [End, End]>>
  /** After a copy's rows are in, of whichever kind: takes out the links that cannot be now. */
  checkLinks?: (tx: Tx, ctx: Actor, what: Restoring) => Promise<void>
  /** Before the rows go in: puts them right in `kept` for what has changed since. */
  place?: (tx: Tx, ctx: Actor, what: Restoring) => Promise<Told>
  /** After they are in: what is worked out from them, and what the delete had made. */
  settle?: (tx: Tx, ctx: Actor, what: Restored) => Promise<Told>
  /**
   * For an old address that is not a thing's own: the deleted thing that it showed last, or null.
   */
  lastAt?: (q: Queryable, ctx: Actor, id: string) => Promise<string | null>
  /** The thing as it is now, or null when it is not there. */
  present: (q: Queryable, workspaceId: WorkspaceId, id: string) => Promise<Present | null>
}
