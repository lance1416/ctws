import type { WorkspaceId } from '@ctws/contracts'
import type { Db, Queryable } from '../../platform/db/client'
import { membershipOf, teamsOf } from '../auth/membership'
import type { Account } from '../auth/service'
import type { Mine } from './source'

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
 * Asks `read` for each team of the person, one after the other, in the order in which they joined
 * them. A team they are out of by its turn, or that is deleted by then, is left out: that they are
 * in it is read in the same moment as its rows.
 */
export async function fromTeams<T>(
  db: Db,
  { home, account, teamsOn }: Asker,
  read: (q: Queryable, at: Mine) => Promise<T>,
): Promise<T[]> {
  const found: T[] = []
  for (const { id } of await teamsOf(db, account.id, teamsOn)) {
    await db.transaction(async (tx) => {
      const membership = await membershipOf(tx, account, id, teamsOn)
      if (membership) found.push(await read(tx, { ...home, workspaceId: id, isTeam: true }))
    }, ONE_MOMENT)
  }
  return found
}

/** The same for the private workspace, and then for each team. */
export async function fromEach<T>(
  db: Db,
  asker: Asker,
  read: (q: Queryable, at: Mine) => Promise<T>,
): Promise<T[]> {
  const own = await db.transaction((tx) => read(tx, asker.home), ONE_MOMENT)
  return [own, ...(await fromTeams(db, asker, read))]
}
