import type { OrganisationId, PersonId } from '@ctws/contracts'
import { asc, inArray, sql } from 'drizzle-orm'
import { scoped, within } from '../../platform/db/scope'
import { byField, type ConnectionSource, named } from '../../shell/connections'
import { monthOf } from './queries'
import { organisations, personRoles } from './tables'

export const organisationConnections: ConnectionSource = {
  // Every job someone has or had here, those they have now first.
  async edges(q, workspaceId, { type, ids }) {
    if (type !== 'person' && type !== 'organisation') return []
    const rows = await q
      .select()
      .from(personRoles)
      .where(
        within(
          scoped(personRoles, workspaceId),
          type === 'person'
            ? inArray(personRoles.personId, [...ids] as PersonId[])
            : inArray(personRoles.organisationId, [...ids] as OrganisationId[]),
        ),
      )
      .orderBy(sql`${personRoles.toMonth} is not null`, asc(personRoles.rank), asc(personRoles.id))
    return rows.map((r) => ({
      ...(type === 'person'
        ? { type: 'organisation' as const, id: r.organisationId }
        : { type: 'person' as const, id: r.personId }),
      reason: byField('works-at', {
        jobTitle: r.title,
        from: monthOf(r.fromMonth),
        to: monthOf(r.toMonth),
        past: r.toMonth !== null,
      }),
    }))
  },
  order: async (q, workspaceId, ids) =>
    (
      await q
        .select({ id: organisations.id })
        .from(organisations)
        .where(
          within(
            scoped(organisations, workspaceId),
            inArray(organisations.id, [...ids] as OrganisationId[]),
          ),
        )
        .orderBy(asc(organisations.name), asc(organisations.id))
    ).map((r) => r.id),
  rows: async (registry, q, workspaceId, ids) =>
    (await named(registry, q, workspaceId, 'organisation', ids)).map((t) => ({
      ...t,
      stage: null,
    })),
}
