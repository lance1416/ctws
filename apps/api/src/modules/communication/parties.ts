import type { NamedParty, WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { scoped } from '../../platform/db/scope'
import type { LinkRegistry } from '../../shell/links'
import { partyNamer } from './names'
import type { StoredParty } from './queries'
import { communications } from './tables'

const counted = z.object({
  type: z.enum(['person', 'organisation', 'address']),
  id: z.string().nullable(),
  address: z.string().nullable(),
  label: z.string().nullable(),
  threads: z.number(),
})

/**
 * Everyone on any thread, with how many they are on, most first: what "With" can be filtered by.
 * `text` keeps those it finds, as each kind's own search reads it.
 */
export async function threadParties(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  text: string | undefined,
): Promise<{ party: NamedParty; threads: number }[]> {
  const result = await q.execute(sql`
    select p.party_type as "type", p.party_id::text as "id",
      case when p.party_type = 'address' then min(p.address) end as "address",
      max(p.label) as "label",
      count(distinct c.thread_id)::int as "threads"
    from communication_parties p
    join communications c on c.id = p.communication_id
    where ${scoped(communications, workspaceId, 'c')}
    group by p.party_type, p.party_id,
      case when p.party_type = 'address' then lower(p.address) end`)
  let rows = rowsOf(result, counted)
  if (text) {
    const found = new Set<string>()
    for (const type of ['person', 'organisation'] as const) {
      for (const thing of await registry.of(type).rows(q, workspaceId, { text, limit: 500 })) {
        found.add(thing.id)
      }
    }
    const lower = text.toLowerCase()
    rows = rows.filter((r) =>
      r.type === 'address'
        ? `${r.label ?? ''}\n${r.address}`.toLowerCase().includes(lower)
        : found.has(r.id!),
    )
  }
  const stored = rows.map((r): StoredParty & { threads: number } => ({ ...r, role: null }))
  const name = await partyNamer(registry, q, workspaceId, [{ parties: stored }])
  return stored
    .flatMap((r) => name([r]).map((party) => ({ party, threads: r.threads })))
    .sort((a, b) => b.threads - a.threads || a.party.name.localeCompare(b.party.name))
}
