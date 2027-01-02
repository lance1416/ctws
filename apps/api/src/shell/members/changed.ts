import type { UserId, Who } from '@ctws/contracts'
import type { SQL } from 'drizzle-orm'
import type { Actor, Reader } from '../../platform/db/scope'

/** What a row says of who made it and who changed it. */
type Signed = {
  madeById: UserId | null
  changedById: UserId | null
  changedByAt: Date | null
  updatedAt: Date
}

/** What a change writes of itself: who made it, and when, which `lastChangedBy` holds together. */
export const changedBy = <At extends Date | SQL<Date>>({ by }: Actor, at: At) => ({
  changedById: by,
  changedByAt: at,
  updatedAt: at,
})

/**
 * Who changed it last; null when nobody has since it was made, and when that is not known: then
 * `changedById` is of a change before the last one. A version before this and the server itself write
 * without saying who.
 */
export const lastChangedBy = ({
  changedById,
  changedByAt,
  updatedAt,
}: Omit<Signed, 'madeById'>): UserId | null =>
  changedByAt?.getTime() === updatedAt.getTime() ? changedById : null

/** The people these rows name as their makers and changers, for `whoAre`; none in a private one. */
export const signersOf = (
  { isTeam }: Pick<Reader, 'isTeam'>,
  rows: readonly Signed[],
): (UserId | null)[] => (isTeam ? rows.flatMap((r) => [r.madeById, lastChangedBy(r)]) : [])

/** Who made a row and who changed it last, as an answer says it. */
export const signed = (
  row: Signed,
  who: ReadonlyMap<UserId, Who>,
): { madeBy: Who | null; changedBy: Who | null } => {
  const named = (id: UserId | null) => (id && who.get(id)) || null
  return { madeBy: named(row.madeById), changedBy: named(lastChangedBy(row)) }
}
