import type { UserId, Who, WorkspaceId } from '@ctws/contracts'
import { and, eq, inArray } from 'drizzle-orm'
import type { Queryable, Tx } from '../../platform/db/client'
import { nameForOthers } from '../auth/profile'
import { users, workspaceMembers, workspaces } from '../auth/tables'
import { NotInThisTeamError } from './errors'

const WHO = {
  id: users.id,
  givenName: users.givenName,
  middleName: users.middleName,
  familyName: users.familyName,
  avatarId: users.avatarId,
}
type Row = Pick<
  typeof users.$inferSelect,
  'id' | 'givenName' | 'middleName' | 'familyName' | 'avatarId'
>

// An account gets into a team only with a name, and cannot empty it.
const toWho = ({ id, avatarId, ...parts }: Row): Who => ({
  id,
  name: nameForOthers(parts) ?? '',
  avatarId,
})

/**
 * The people that rows name by their ids, as others see them. The ids must come from rows that
 * the reader may see. Without any id, as in a private workspace, nothing is read.
 */
export async function whoAre(
  q: Queryable,
  ids: readonly (UserId | null)[],
): Promise<ReadonlyMap<UserId, Who>> {
  const asked = [...new Set(ids.filter((id) => id !== null))]
  if (asked.length === 0) return new Map()
  const rows = await q.select(WHO).from(users).where(inArray(users.id, asked))
  return new Map(rows.map((row) => [row.id, toWho(row)]))
}

/**
 * The member of this team with that id, who stays one until the transaction ends. Throws for
 * anybody else, and in a private workspace for its owner too.
 */
export async function teamMember(tx: Tx, workspaceId: WorkspaceId, id: UserId): Promise<Who> {
  const [row] = await tx
    .select(WHO)
    .from(workspaceMembers)
    .innerJoin(users, eq(users.id, workspaceMembers.userId))
    .innerJoin(workspaces, eq(workspaces.id, workspaceMembers.workspaceId))
    .where(
      and(
        eq(workspaceMembers.workspaceId, workspaceId),
        eq(workspaceMembers.userId, id),
        eq(workspaces.kind, 'team'),
      ),
    )
    .for('key share', { of: workspaceMembers })
  if (!row) throw new NotInThisTeamError()
  return toWho(row)
}
