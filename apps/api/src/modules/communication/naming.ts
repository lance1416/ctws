import type { ObjectType, WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'

/** How many messages have this person or organisation on them, in any role. */
export async function messagesNaming(
  q: Queryable,
  workspaceId: WorkspaceId,
  who: { type: ObjectType; ids: readonly string[] },
): Promise<number> {
  if (who.type !== 'person' && who.type !== 'organisation') return 0
  const [row] = rowsOf(
    await q.execute(sql`
      select count(distinct c.id)::int as n from communication_parties p
      join communications c on c.id = p.communication_id
      where c.workspace_id = ${workspaceId} and p.party_type = ${who.type}
        and p.party_id in (${sql.join(
          who.ids.map((id) => sql`${id}::uuid`),
          sql`, `,
        )})`),
    z.object({ n: z.number() }),
  )
  return row!.n
}
