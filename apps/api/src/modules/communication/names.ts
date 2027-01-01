import type { NamedParty } from '@ctws/contracts'
import { avatarInitials, splitName } from '@ctws/core'
import type { Reader } from '../../platform/db/scope'
import type { Queryable } from '../../platform/db/client'
import type { LinkRegistry } from '../../shell/links'
import { deletedNamed, namesOfDeleted } from '../../shell/tombstones'
import type { StoredParty } from './queries'

/** Names a row's parties, one deleted since by the name it had. */
export type Namer = (parties: readonly StoredParty[]) => NamedParty[]

/** The people and organisations a text finds, each by its own kind's search, or by the name one had. */
export async function partiesFound(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  text: string,
  limit: number,
): Promise<{ person: string[]; organisation: string[] }> {
  const { workspaceId } = reader
  const found = async (type: 'person' | 'organisation') => [
    ...(await registry.of(type).rows(q, reader, { text, limit })).map((t) => t.id),
    ...(await deletedNamed(q, workspaceId, type, text)),
  ]
  return { person: await found('person'), organisation: await found('organisation') }
}

/**
 * A namer for every party of these rows, through the registry: one lookup per kind, so this
 * module never reads the people or organisations tables.
 */
export async function partyNamer(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  rows: readonly { parties: readonly StoredParty[] }[],
): Promise<Namer> {
  const { workspaceId } = reader
  const found = new Map<string, Awaited<ReturnType<ReturnType<LinkRegistry['of']>['rows']>>[0]>()
  const deleted = new Map<string, string>()
  for (const type of ['person', 'organisation'] as const) {
    const ids = [
      ...new Set(rows.flatMap((r) => r.parties.flatMap((p) => (p.type === type ? [p.id!] : [])))),
    ]
    if (ids.length === 0) continue
    for (const thing of await registry.of(type).rows(q, reader, { ids, limit: ids.length })) {
      found.set(`${type}:${thing.id}`, thing)
    }
    const left = ids.filter((id) => !found.has(`${type}:${id}`))
    for (const [id, name] of await namesOfDeleted(q, workspaceId, type, left)) {
      deleted.set(`${type}:${id}`, name)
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
      if (thing) return [{ type: 'organisation', id: thing.id, name: thing.title, role: p.role }]
      const name = deleted.get(`${p.type}:${p.id}`)
      if (name === undefined) return []
      const was = { id: p.id!, name, role: p.role, deleted: true as const }
      return p.type === 'organisation'
        ? [{ type: 'organisation', ...was }]
        : [
            {
              type: 'person',
              ...was,
              address: p.address,
              initials: avatarInitials(splitName(name)),
              avatarId: null,
              org: null,
            },
          ]
    })
}
