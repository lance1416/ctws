import { isDeepStrictEqual } from 'node:util'
import type { UserId } from '@ctws/contracts'
import { and, desc, eq, type SQL, sql } from 'drizzle-orm'
import type { Tx } from '../../platform/db/client'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { ChangedSinceError } from '../../platform/errors'
import { events, type Subject } from '../events'
import { whoAre } from './who'

/** The name of that person, for a refusal; null when it is who asks. */
export async function nameOfOther(tx: Tx, ctx: Actor, by: UserId | null): Promise<string | null> {
  if (by === null || by === ctx.by) return null
  return (await whoAre(tx, [by])).get(by)?.name ?? null
}

/** The events that say of a `field` that it was changed, in the log of a kind that names it so. */
export const isOfField = (field: string): SQL =>
  sql`(${events.type} = 'field_changed' and ${events.payload} ->> 'field' = ${field})`

/**
 * Throws when one of the fields of `ifStill` is not so any more: the action that an Undo takes back
 * left them so. Call it with the row locked. Who changed the field is who its last event is of;
 * `isOf` finds the events of a field, and one that has none is laid to `changedById`.
 */
export async function assertStill(
  tx: Tx,
  ctx: Actor,
  subject: Subject,
  {
    ifStill,
    now,
    isOf,
    changedById,
  }: {
    ifStill: object
    now: object
    isOf: (field: string) => SQL | undefined
    changedById: UserId | null
  },
): Promise<void> {
  const is = now as Record<string, unknown>
  const changed = Object.entries(ifStill).find(([field, was]) => !isDeepStrictEqual(is[field], was))
  if (!changed) return
  const named = isOf(changed[0])
  const [last] = named
    ? await tx
        .select({ byId: events.byId })
        .from(events)
        .where(
          within(
            scoped(events, ctx.workspaceId),
            and(eq(events.objectType, subject.type), eq(events.objectId, subject.id), named)!,
          ),
        )
        .orderBy(desc(events.occurredAt), desc(events.id))
        .limit(1)
    : []
  throw new ChangedSinceError(await nameOfOther(tx, ctx, last ? last.byId : changedById))
}
