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

/** Who changed a field of a thing last; null where that is not known. */
type Whose = (field: string) => Promise<UserId | null>

/**
 * That, as the log of the thing says it: `isOf` finds the events of a field. Of a field that has
 * none only this much is known: whoever changed the thing last, which `lastChangedBy` says, is the
 * last who can have changed it.
 */
export const inTheLog =
  (
    tx: Tx,
    ctx: Actor,
    subject: Subject,
    isOf: (field: string) => SQL | undefined,
    lastBy: UserId | null,
  ): Whose =>
  async (field) => {
    const named = isOf(field)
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
    if (last) return last.byId
    return lastBy === ctx.by ? lastBy : null
  }

/**
 * `replaced` of the answer to a change in a team: what each field that it names `was` under the lock.
 * An Undo has none, and a private workspace has nobody else who could have changed it.
 */
export function replacedBy<T extends object>(
  ctx: Actor,
  patch: { ifStill?: unknown; [field: string]: unknown },
  was: T,
): { replaced?: Partial<T> } {
  if (!ctx.isTeam || patch.ifStill) return {}
  const fields = Object.keys(patch).filter((field) => field in was)
  return { replaced: Object.fromEntries(fields.map((f) => [f, was[f as keyof T]])) as Partial<T> }
}

/**
 * Throws when one of the fields of `ifStill` is not so any more: the action that an Undo takes back
 * left them so. Call it with the row locked. It names who else changed one of them, where there is
 * one. Where the person has himself made all that the Undo writes as in `next`, the Undo has gone
 * through before and is sent again, as its answer was lost.
 */
export async function assertStill(
  tx: Tx,
  ctx: Actor,
  {
    ifStill,
    next,
    now,
  }: {
    ifStill: object
    /** What the Undo writes. */
    next: object
    now: object
  },
  whose: Whose,
): Promise<void> {
  const is = now as Record<string, unknown>
  const isAs = (fields: object) => (field: string) =>
    isDeepStrictEqual(is[field], (fields as Record<string, unknown>)[field])
  const fields = Object.keys(ifStill)
  const changed = fields.filter((field) => !isAs(ifStill)(field))
  // Only the values are compared. The last event of a field can be from before the action, which is
  // not always in the log: asking whose it is would refuse an Undo that takes nothing from anybody.
  // So what another person has changed and changed back is not seen.
  if (changed.length === 0) return
  const by = new Set<UserId | null>()
  for (const field of changed) by.add(await whose(field))
  const other = [...by].find((one) => one !== null && one !== ctx.by) ?? null
  const written = fields.filter((field) => field in next)
  const isOwn = by.size === 1 && by.has(ctx.by)
  if (isOwn && written.length > 0 && written.every(isAs(next))) return
  throw new ChangedSinceError(await nameOfOther(tx, ctx, other))
}
