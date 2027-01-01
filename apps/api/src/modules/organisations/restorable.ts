import { organisationId } from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { lockMessages } from '../../platform/db/locks'
import { rowsOf } from '../../platform/db/raw'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { bringBackWaiting, type Restorable, type Restoring } from '../../shell/deletions'
import { messagesWith } from '../../shell/tombstones'
import { organisations } from './tables'

/** How a deleted organisation comes back, with the jobs people had at it and its turns. */
export const organisationRestorable: Restorable = {
  type: 'organisation',
  lock: lockMessages,
  links: {
    person_roles: (row) => [
      { type: 'person', id: String(row.person_id) },
      { type: 'organisation', id: String(row.organisation_id) },
    ],
  },
  settle,
  present: async (q, { workspaceId }, id) => {
    const [row] = await q
      .select({ name: organisations.name })
      .from(organisations)
      .where(
        within(scoped(organisations, workspaceId), eq(organisations.id, organisationId.parse(id))),
      )
    return row ? { title: row.name, in: null, archived: false } : null
  },
}

/** A message that lost its turn to a later delete of the other party waits in that copy. */
async function settle(tx: Tx, ctx: Actor, { id }: Restoring) {
  const found = rowsOf(
    await tx.execute(sql`
      select c.id::text from communications c
      where c.workspace_id = ${ctx.workspaceId}
        and c.id in ${messagesWith({ type: 'organisation', id })}`),
    z.object({ id: z.string() }),
  )
  await bringBackWaiting(
    tx,
    ctx,
    'communications',
    found.map((m) => m.id),
  )
  return {}
}
