import { isDeepStrictEqual } from 'node:util'
import type { TaskEventType, TaskId, UserId } from '@ctws/contracts'
import { and, asc, eq, gte } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { events, TAKEN_BACK_MS } from '../../shell/events'

const change = z.object({ from: z.unknown(), to: z.unknown() }).loose()
type Change = z.output<typeof change>
type Said = { change: Change; byId: UserId | null }

/**
 * The change of this task that one about to be written takes back, by the review's rule
 * (`standing`): the last of its type still standing, reversed soon after. What it says it took
 * away (when the task was finished, when it reached its stage) is then the task's again, as if
 * neither had happened. Null for a change that stands on its own, as one does that puts back what
 * someone else did, and nothing takes back one that says that it `stands`.
 *
 * Changes taken back since are passed over, so undoing several in turn gives each its own.
 */
export async function takenBack(
  tx: Tx,
  ctx: Actor,
  id: TaskId,
  type: TaskEventType,
  now: Change,
): Promise<Change | null> {
  const since = new Date(ctx.now.getTime() - TAKEN_BACK_MS)
  const rows = await tx
    .select({ payload: events.payload, byId: events.byId })
    .from(events)
    .where(
      within(
        scoped(events, ctx.workspaceId),
        and(
          eq(events.objectType, 'task'),
          eq(events.objectId, id),
          eq(events.type, type),
          gte(events.occurredAt, since),
        )!,
      ),
    )
    .orderBy(asc(events.occurredAt), asc(events.id))
  const reverses = (a: Said, b: Said) =>
    b.change.stands !== true &&
    (b.byId === null || b.byId === a.byId) &&
    isDeepStrictEqual(a.change.from, b.change.to) &&
    isDeepStrictEqual(a.change.to, b.change.from)
  const standing: Said[] = []
  for (const row of rows) {
    const next = { change: change.parse(row.payload), byId: row.byId }
    const last = standing.at(-1)
    if (last && reverses(next, last)) standing.pop()
    else standing.push(next)
  }
  const last = standing.at(-1)
  return last && reverses({ change: now, byId: ctx.by }, last) ? last.change : null
}
