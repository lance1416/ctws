import { thingAddress } from '@ctws/core'
import type { Reader } from '../../platform/db/scope'
import type { Queryable } from '../../platform/db/client'
import { type Endpoint, exists, idsOf } from '../links/read'
import type { LinkRegistry } from '../links/registry'
import { relationsAmong } from '../relations/read'
import type { Resource } from './tables'

/** Without the addresses of things the owner is linked to: the connection is shown in their place. */
export async function unconnected(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  owner: { type: Endpoint['type']; ids: string[] },
  rows: Resource[],
): Promise<Resource[]> {
  const { workspaceId } = reader
  const named = rows.flatMap((r) => {
    const thing = r.pinnedRank === null ? thingAddress(r.url) : null
    return thing ? [{ id: r.id, thing }] : []
  })
  if (named.length === 0) return rows
  const linked = (await relationsAmong(q, workspaceId, owner)).filter(
    (r) => r.reason.how === 'linked',
  )
  const hidden = new Set<string>()
  for (const { id, thing } of named) {
    if (!(await exists(registry, q, reader, thing))) continue
    const ids = await idsOf(registry, q, workspaceId, thing)
    if (linked.some((l) => l.type === thing.type && ids.includes(l.id))) hidden.add(id)
  }
  return rows.filter((r) => !hidden.has(r.id))
}
