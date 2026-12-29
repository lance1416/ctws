import type { LinkCandidate, ObjectType, WorkspaceId } from '@ctws/contracts'
import type { Queryable } from '../../platform/db/client'
import type { LinkRegistry } from './registry'

/** One thing, by kind and id. */
export type Endpoint = { type: ObjectType; id: string }

/** Every id of the one thing `end` names: its own alone, but for what has `same`. */
export async function idsOf(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  end: Endpoint,
): Promise<string[]> {
  const same = (await registry.of(end.type).same?.(q, workspaceId, end.id)) ?? []
  return same.includes(end.id) ? same : [end.id, ...same]
}

/**
 * Things by name among the kinds asked; given the thing being related from, anything but itself.
 */
export async function candidatesFor(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  of: Endpoint | null,
  text: string,
  perType: number,
  kinds: readonly ObjectType[] = registry.order,
): Promise<LinkCandidate[]> {
  const own = of ? await idsOf(registry, q, workspaceId, of) : []
  const found = await Promise.all(
    registry.order
      .filter((type) => kinds.includes(type))
      .map(async (type) => {
        const rows = await registry.of(type).rows(q, workspaceId, { text, limit: perType })
        return rows.filter((r) => !(type === of?.type && own.includes(r.id)))
      }),
  )
  return found.flat()
}

/** Whether a thing exists and this workspace may see it: every cross-module write checks here. */
export async function exists(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  end: Endpoint,
): Promise<boolean> {
  const rows = await registry.of(end.type).rows(q, workspaceId, { ids: [end.id], limit: 1 })
  return rows.length > 0
}
