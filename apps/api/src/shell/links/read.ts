import type { LinkCandidate, ObjectType, WorkspaceId } from '@ctws/contracts'
import type { Reader } from '../../platform/db/scope'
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
 * Things by name among the kinds asked, a few of each; given the thing being related from, anything
 * but itself and `but`.
 */
export async function candidatesFor(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  of: Endpoint | null,
  ask: { text: string; perType: number; kinds?: readonly ObjectType[] | undefined },
  but: readonly Endpoint[] = [],
): Promise<LinkCandidate[]> {
  const { workspaceId } = reader
  const { text, perType, kinds = registry.order } = ask
  const own = of ? await idsOf(registry, q, workspaceId, of) : []
  const found = await Promise.all(
    registry.order
      .filter((type) => kinds.includes(type))
      .map(async (type) => {
        const out = new Set(but.filter((e) => e.type === type).map((e) => e.id))
        if (type === of?.type) for (const id of own) out.add(id)
        const rows = await registry.of(type).rows(q, reader, { text, limit: perType + out.size })
        const few: LinkCandidate[] = []
        for (const row of rows) {
          if (few.length === perType) break
          if (out.has(row.id)) continue
          // Another row of a thing left out is left out too.
          if (out.size > 0 && registry.of(type).same) {
            const all = await idsOf(registry, q, workspaceId, row)
            if (all.some((id) => out.has(id))) continue
          }
          few.push(row)
        }
        return few
      }),
  )
  return found.flat()
}

/** Whether a thing exists and this workspace may see it: every cross-module write checks here. */
export async function exists(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  end: Endpoint,
): Promise<boolean> {
  const rows = await registry.of(end.type).rows(q, reader, { ids: [end.id], limit: 1 })
  return rows.length > 0
}
