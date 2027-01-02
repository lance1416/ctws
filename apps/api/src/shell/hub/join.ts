import type { UserId, WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import type { Db, Queryable } from '../../platform/db/client'
import { membershipOf, teamsOf } from '../auth/membership'
import type { Account } from '../auth/service'
import type { Mine } from './source'
import { inTurns } from './turns'

/** Who asks, in the private workspace, and whether the server has teams. */
export type Asker = { home: Mine; account: Pick<Account, 'id' | 'homeId'>; teamsOn: boolean }

/** One snapshot, so that what is read of a workspace is of one moment. */
const ONE_MOMENT = { isolationLevel: 'repeatable read', accessMode: 'read only' } as const

/** Each of these rows, saying which workspace it is of. */
export const rowsAt = <T extends object>(
  { workspaceId }: Pick<Mine, 'workspaceId'>,
  rows: readonly T[],
): (T & { workspaceId: WorkspaceId })[] => rows.map((row) => ({ ...row, workspaceId }))

/**
 * Three reads of one person at once, over all that their page asks: each takes one of the ten
 * connections there are, and others need theirs.
 */
const inTurn = inTurns<UserId>(3)

/**
 * Asks `read` for each team of the person, in the order in which they joined them. A team they are
 * out of by its turn, or that is deleted by then, is left out: that they are in it is read in the
 * same moment as its rows.
 */
export const fromTeams = <T>(
  db: Db,
  asker: Asker,
  read: (q: Queryable, at: Mine) => Promise<T>,
): Promise<T[]> => readAll(db, asker, [], read)

/** The same for the private workspace, and then for each team. */
export const fromEach = <T>(
  db: Db,
  asker: Asker,
  read: (q: Queryable, at: Mine) => Promise<T>,
): Promise<T[]> => readAll(db, asker, [asker.home], read)

async function readAll<T>(
  db: Db,
  { home, account, teamsOn }: Asker,
  first: readonly Mine[],
  read: (q: Queryable, at: Mine) => Promise<T>,
): Promise<T[]> {
  const readOne = (at: Mine): Promise<T[]> =>
    inTurn(account.id, () =>
      db.transaction(async (tx) => {
        // The database takes the path of a task for far more work than it is, and would compile the
        // statement for many times longer than it runs.
        await tx.execute(sql`set local jit = off`)
        const isIn =
          !at.isTeam || (await membershipOf(tx, account, at.workspaceId, teamsOn)) !== null
        return isIn ? [await read(tx, at)] : []
      }, ONE_MOMENT),
    )

  const teams = await inTurn(account.id, () => teamsOf(db, account.id, teamsOn))
  const places = [...first, ...teams.map(({ id }) => ({ ...home, workspaceId: id, isTeam: true }))]
  return (await Promise.all(places.map(readOne))).flat()
}
