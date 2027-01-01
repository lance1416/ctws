import { avatarInitials, workplaceOf } from '@ctws/core'
import type { PersonId } from '@ctws/contracts'
import { asc, eq, or, sql } from 'drizzle-orm'
import { startsWith, writtenMatches } from '../../platform/db/sql'
import { scoped, within } from '../../platform/db/scope'
import {
  countWhere,
  deepText,
  excerptFor,
  wanted,
  withAlso,
  type Linkable,
} from '../../shell/links'
import { rolesOf } from '../organisations'
import { foundBy } from './queries'
import { addEmail } from './service'
import { people, personAliases, personChannels } from './tables'

const WRITTEN = ['people.note']

/** By name as `foundBy` has it, and, for a search, by the note. */
const foundAs = (text: string, notes: boolean | undefined) =>
  text === '' ? undefined : notes ? or(foundBy(text), writtenMatches(WRITTEN, text)) : foundBy(text)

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
  count: (q, { workspaceId }, text, also, notes) =>
    countWhere(
      q,
      people,
      within(scoped(people, workspaceId), withAlso(foundAs(text, notes), people.id, also)),
    ),
  rows: async (q, { workspaceId }, want) => {
    const deep = deepText(want)
    const {
      where: byIds,
      orderBy,
      limit,
      offset,
      named,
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
        // Their organisations, aliases and channels count as the name here.
        ...(deep ? { written: WRITTEN, named: foundBy(deep) } : {}),
      },
      [asc(people.name), asc(people.id)],
    )
    const where =
      'text' in want ? withAlso(foundAs(want.text, want.notes), people.id, want.also) : byIds
    const rows = await q
      .select({
        id: people.id,
        name: people.name,
        givenName: people.givenName,
        familyName: people.familyName,
        avatarId: people.avatarId,
        org: people.org,
        written: deep
          ? sql<string | null>`case when ${named} then null else ${people.note} end`
          : sql<null>`null`,
      })
      .from(people)
      .where(within(scoped(people, workspaceId), where))
      .orderBy(...orderBy)
      .limit(limit)
      .offset(offset)
    const roles = await rolesOf(
      q,
      workspaceId,
      rows.map((r) => r.id),
    )
    return rows.map((r) => ({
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
      ...(deep ? { excerpt: excerptFor([r.written], deep) } : {}),
    }))
  },
}
