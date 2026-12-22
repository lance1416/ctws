import type { NamedParty, WorkspaceId } from '@ctws/contracts'
import type { Queryable } from '../../platform/db/client'
import type { LinkRegistry } from '../../shell/links'
import type { StoredParty } from './queries'

/** Names a row's parties, leaving out those the workspace can no longer see. */
export type Namer = (parties: readonly StoredParty[]) => NamedParty[]

/**
 * A namer for every party of these rows, through the registry: one lookup per kind, so this
 * module never reads the people or organisations tables.
 */
export async function partyNamer(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  rows: readonly { parties: readonly StoredParty[] }[],
): Promise<Namer> {
  const found = new Map<string, Awaited<ReturnType<ReturnType<LinkRegistry['of']>['rows']>>[0]>()
  for (const type of ['person', 'organisation'] as const) {
    const ids = [
      ...new Set(rows.flatMap((r) => r.parties.flatMap((p) => (p.type === type ? [p.id!] : [])))),
    ]
    if (ids.length === 0) continue
    for (const thing of await registry.of(type).rows(q, workspaceId, { ids, limit: ids.length })) {
      found.set(`${type}:${thing.id}`, thing)
    }
  }
  return (parties) =>
    parties.flatMap((p): NamedParty[] => {
      if (p.type === 'address') {
        const { address, label, role } = p
        return [{ type: 'address', address: address!, label, name: label ?? address!, role }]
      }
      const thing = found.get(`${p.type}:${p.id}`)
      if (thing?.type === 'person') {
        const { id, title, initials, avatarId, org } = thing
        return [
          {
            type: 'person',
            id,
            name: title,
            role: p.role,
            address: p.address,
            initials,
            avatarId,
            org,
          },
        ]
      }
      return thing ? [{ type: 'organisation', id: thing.id, name: thing.title, role: p.role }] : []
    })
}
