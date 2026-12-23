import { avatarInitials, workplaceOf } from '@ctws/core'
import type { PersonId } from '@ctws/contracts'
import { asc, eq, sql } from 'drizzle-orm'
import { startsWith } from '../../platform/db/sql'
import { scoped, within } from '../../platform/db/scope'
import { countWhere, wanted, type Linkable } from '../../shell/links'
import { rolesOf } from '../organisations'
import { foundBy } from './queries'
import { addEmail } from './service'
import { people, personAliases, personChannels } from './tables'

export const personLinkable: Linkable = {
  type: 'person',
  // Their aliases ("Mira" beside "Mira Chen"), as text may call them by.
  otherNames: async (q, workspaceId, id) => {
    const rows = await q
      .select({ name: personAliases.name })
      .from(personAliases)
      .innerJoin(people, eq(people.id, personAliases.personId))
      .where(within(scoped(people, workspaceId), eq(people.id, id as PersonId)))
    return rows.map((r) => r.name)
  },
  byEmail: async (q, workspaceId, address) => {
    const rows = await q
      .selectDistinct({ id: people.id })
      .from(people)
      .innerJoin(personChannels, eq(personChannels.personId, people.id))
      .where(
        within(
          scoped(people, workspaceId),
          eq(personChannels.kind, 'email'),
          sql`lower(${personChannels.value}) = lower(${address})`,
        ),
      )
    return rows.map((r) => r.id)
  },
  addEmail: (tx, actor, id, address) => addEmail(tx, actor, id as PersonId, address),
  count: (q, workspaceId, text) =>
    countWhere(
      q,
      people,
      within(scoped(people, workspaceId), text === '' ? undefined : foundBy(text)),
    ),
  rows: async (q, workspaceId, want) => {
    const {
      where: byIds,
      orderBy,
      limit,
      offset,
    } = wanted(
      want,
      {
        id: people.id,
        title: people.name,
        text: ['people.name'],
        // "Wendy" starts 李雯's other name, so she is among the first.
        alsoStarts: (text) => sql`exists (
          select 1 from person_aliases al
          where al.person_id = people.id and ${startsWith('al.name', text)}
        )`,
      },
      [asc(people.name), asc(people.id)],
    )
    const where = 'text' in want ? (want.text === '' ? undefined : foundBy(want.text)) : byIds
    const found = await q
      .select({
        id: people.id,
        name: people.name,
        givenName: people.givenName,
        familyName: people.familyName,
        avatarId: people.avatarId,
        org: people.org,
      })
      .from(people)
      .where(within(scoped(people, workspaceId), where))
      .orderBy(...orderBy)
      .limit(limit)
      .offset(offset)
    const roles = await rolesOf(
      q,
      workspaceId,
      found.map((r) => r.id),
    )
    return found.map((r) => ({
      type: 'person',
      id: r.id,
      title: r.name,
      initials: avatarInitials(r),
      avatarId: r.avatarId,
      org: workplaceOf({
        org: r.org,
        roles: (roles.get(r.id) ?? []).map((x) => ({
          organisationName: x.organisationName,
          from: x.fromMonth,
          to: x.toMonth,
        })),
      }),
    }))
  },
}
