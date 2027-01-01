import { type PersonId, personId } from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { lockMessages } from '../../platform/db/locks'
import { rowsOf } from '../../platform/db/raw'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { bringBackWaiting, type Restorable, type Restoring } from '../../shell/deletions'
import { messagesWith } from '../../shell/tombstones'
import { people } from './tables'

const project = (id: unknown) => ({ type: 'project' as const, id: String(id) })

/** How a deleted person comes back, with their photo, their places and their turns. */
export const personRestorable: Restorable = {
  type: 'person',
  lock: lockMessages,
  links: {
    person_projects: (row) => [
      { type: 'person', id: String(row.person_id) },
      project(row.project_id),
    ],
  },
  settle,
  present: async (q, { workspaceId }, id) => {
    const [row] = await q
      .select({ name: people.name })
      .from(people)
      .where(within(scoped(people, workspaceId), eq(people.id, personId.parse(id))))
    return row ? { title: row.name, in: null, archived: false } : null
  },
}

async function settle(tx: Tx, ctx: Actor, { id }: Restoring) {
  await attendAgain(tx, id as PersonId)
  // A message that lost its turn to a later delete of the other party waits in that copy.
  const found = rowsOf(
    await tx.execute(sql`
      select c.id::text from communications c
      where c.workspace_id = ${ctx.workspaceId} and c.id in ${messagesWith({ type: 'person', id })}`),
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

/**
 * The meetings held before the delete named them by the deleted name, and so did the parts split
 * off one since: they attend them again.
 */
async function attendAgain(tx: Tx, id: PersonId) {
  await tx.execute(sql`
    insert into meeting_attendees (meeting_id, person_id)
    select meeting_id, person_id from meeting_deleted_attendees where person_id = ${id}
    on conflict do nothing`)
  await tx.execute(sql`delete from meeting_deleted_attendees where person_id = ${id}`)
}
