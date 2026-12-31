import { type CommunicationId, communicationId } from '@ctws/contracts'
import { messageName } from '@ctws/core'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { lockMessages } from '../../platform/db/locks'
import { rowsOf } from '../../platform/db/raw'
import { type Actor, scoped, within } from '../../platform/db/scope'
import {
  type Change,
  handChanges,
  inACopy,
  type Restorable,
  type Restoring,
  rowsIn,
  type SavedRow,
  type Told,
  wentWith,
} from '../../shell/deletions'
import type { LinkRegistry } from '../../shell/links'
import { inProject, projectGone } from '../../shell/projects'
import { giveRemindersBack, leaveMessages, setAsideReminders } from '../../shell/tombstones'
import { partyNamer } from './names'
import { getCommunication } from './queries'
import { communications } from './tables'

type Kept = Restoring['kept']

/** How a deleted message comes back, into its thread. */
export const communicationRestorable = (registry: LinkRegistry): Restorable => ({
  type: 'communication',
  lock: lockMessages,
  place,
  settle,
  // A thread has an address, and goes with the last message of it.
  lastAt: (q, ctx, id) => wentWith(q, ctx, { table: 'communication_threads', id }),
  present: async (q, workspaceId, id) => {
    const [row] = await q
      .select({ projectId: communications.projectId })
      .from(communications)
      .where(
        within(
          scoped(communications, workspaceId),
          eq(communications.id, communicationId.parse(id)),
        ),
      )
    if (!row) return null
    const message = await getCommunication(q, workspaceId, id as CommunicationId)
    const name = await partyNamer(registry, q, workspaceId, [message])
    return {
      title: messageName({ ...message, parties: name(message.parties) }),
      ...(await inProject(q, workspaceId, row.projectId)),
    }
  },
})

async function place(tx: Tx, ctx: Actor, { id, kept }: Restoring): Promise<Told> {
  setAsideReminders(kept)
  const message = rowsIn(kept.rows, 'communications').find((r) => r.id === id)!
  const threadGone = await placeThread(tx, ctx, kept, id, String(message.thread_id))
  asOneParty(kept)
  const project = await projectGone(tx, ctx.workspaceId, message.project_id)
  if (project.elsewhere) return project
  return threadGone ? { elsewhere: { why: 'gone', lost: 'communication' } } : {}
}

/**
 * The thread goes back with the message, under its old id, where it went with it or with others
 * that may still come back. Says whether it is gone: it stayed when this was deleted, and no
 * copy but this one holds it now.
 */
async function placeThread(
  tx: Tx,
  ctx: Actor,
  kept: Kept,
  message: string,
  id: string,
): Promise<boolean> {
  const [there] = rowsOf(
    await tx.execute(sql`
      select id from communication_threads
      where id = ${id} and workspace_id = ${ctx.workspaceId} for update`),
    z.object({ id: z.string() }),
  )
  if (there) {
    kept.rows = kept.rows.filter((g) => g.table !== 'communication_threads')
    return false
  }
  if (!kept.changed.some((c) => c.table === 'communication_threads')) return false
  const row = { table: 'communication_threads', id }
  return !(await inACopy(tx, ctx, row, { but: message }))
}

const STRENGTH = [null, 'bcc', 'cc', 'to', 'from']
const stronger = (a: unknown, b: unknown) =>
  STRENGTH.indexOf(a as string | null) >= STRENGTH.indexOf(b as string | null) ? a : b

/** Two organisations on it merged since are one, as the merge makes them of a message there. */
function asOneParty(kept: Kept) {
  for (const group of kept.rows) {
    if (group.table !== 'communication_parties') continue
    const seen = new Map<string, SavedRow>()
    group.rows = group.rows.filter((row) => {
      if (row.party_id === null) return true
      const key = JSON.stringify([row.communication_id, row.party_type, row.party_id])
      const first = seen.get(key)
      if (!first) {
        seen.set(key, row)
        return true
      }
      first.role = stronger(first.role, row.role)
      first.kept_role = stronger(first.kept_role, row.kept_role)
      return false
    })
  }
}

const NOBODY = { awaiting_reply: false, follow_up_on: null, turn: 'nobody', turn_on: null }
const HOLDERS = { person: 'people', organisation: 'organisations' } as const

/**
 * Those on it may have been deleted since: then it is nobody's turn, as their delete would have
 * left it, and the turn goes to their copies to come back with them.
 */
async function settle(tx: Tx, ctx: Actor, { id, kept }: Restoring): Promise<Told> {
  await giveRemindersBack(tx, ctx, { id, kept })
  const [was] = rowsOf(
    await tx.execute(sql`
      select awaiting_reply, follow_up_on::text, turn, turn_on::text from communications
      where id = ${id} and (awaiting_reply or turn is distinct from 'nobody')`),
    z.record(z.string(), z.unknown()),
  )
  if (!was) return {}
  await leaveMessages(tx, ctx, { type: 'communication', id })
  const [left] = rowsOf(
    await tx.execute(
      sql`select 1 as left from communications where id = ${id} and turn = 'nobody'`,
    ),
    z.object({ left: z.number() }),
  )
  if (!left) return {}
  const parties = rowsOf(
    await tx.execute(sql`
      select party_type as type, party_id::text as id from communication_parties
      where communication_id = ${id} and party_id is not null`),
    z.object({ type: z.enum(['person', 'organisation']), id: z.string() }),
  )
  const { schema } = kept.rows.find((g) => g.table === 'communications')!
  const change: Change = { schema, table: 'communications', id, was, now: NOBODY, edited: true }
  await handChanges(
    tx,
    ctx,
    parties.map((p) => ({ for: { table: HOLDERS[p.type], id: p.id }, change })),
  )
  return {}
}
