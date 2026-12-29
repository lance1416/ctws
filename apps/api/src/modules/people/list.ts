import {
  BIRTHDAY_SOON_DAYS,
  type PeopleRowsQuery,
  type PeopleRowsResponse,
  type WorkspaceId,
} from '@ctws/contracts'
import { avatarInitials, currentRole } from '@ctws/core'
import { asc, eq } from 'drizzle-orm'
import type { Queryable } from '../../platform/db/client'
import { pageOf, type PageAsked, spanOf } from '../../platform/db/page'
import { scoped, within } from '../../platform/db/scope'
import { groupBy } from '../../platform/values'
import { lastAbout, type LinkRegistry } from '../../shell/links'
import { monthOf, rolesOf } from '../organisations'
import { listBirthdays } from './birthdays'
import { listCircles } from './circles'
import { foundBy } from './queries'
import { circles, people, personCircles } from './tables'
import { touchSides } from './touch'

type Asked = Omit<PeopleRowsQuery, 'view' | 'limit' | 'cursor'> & PageAsked

/**
 * Everyone as the People list shows them. Read whole and narrowed here: the last exchange and the
 * next birthday are worked out, not columns, and a filter or a sort on them is over everyone.
 */
export async function peopleRows(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  asked: Asked,
  now: Date,
  timezone: string,
): Promise<PeopleRowsResponse> {
  const everyone = await q
    .select({
      id: people.id,
      name: people.name,
      givenName: people.givenName,
      familyName: people.familyName,
      sortKey: people.sortKey,
      avatarId: people.avatarId,
      org: people.org,
      title: people.title,
      createdAt: people.createdAt,
    })
    .from(people)
    .where(scoped(people, workspaceId))
    .orderBy(asc(people.sortKey), asc(people.name), asc(people.id))
  const ids = everyone.map((p) => p.id)
  const [roles, memberships, last, birthdays, inCircles, matching] = await Promise.all([
    rolesOf(q, workspaceId, ids),
    q
      .select({ personId: personCircles.personId, circleId: personCircles.circleId })
      .from(personCircles)
      .innerJoin(circles, eq(circles.id, personCircles.circleId))
      .where(scoped(circles, workspaceId))
      .orderBy(asc(circles.rank), asc(circles.id)),
    lastAbout(registry, q, workspaceId, ids, now),
    listBirthdays(q, workspaceId, now, timezone),
    listCircles(q, workspaceId),
    asked.q
      ? q
          .select({ id: people.id })
          .from(people)
          .where(within(scoped(people, workspaceId), foundBy(asked.q)))
      : undefined,
  ])
  const circlesOf = groupBy(
    memberships,
    (m) => m.personId,
    (m) => m.circleId,
  )
  const birthdayOf = new Map(
    [...birthdays.coming, ...birthdays.later].map((b) => [
      b.personId,
      { day: b.day, inDays: b.inDays },
    ]),
  )
  const side = touchSides(now, timezone)

  const rows = everyone.map((p) => {
    const held = (roles.get(p.id) ?? []).map((r) => ({
      ...r,
      from: monthOf(r.fromMonth),
      to: monthOf(r.toMonth),
    }))
    // As `workplaceOf`: their roles say where they are; the text is for someone with none.
    const current = held.length > 0 ? currentRole(held) : undefined
    return {
      createdAt: p.createdAt,
      said: {
        id: p.id,
        name: p.name,
        initials: avatarInitials(p),
        avatarId: p.avatarId,
        sortKey: p.sortKey,
        organisationId: current?.organisationId ?? null,
        organisationName: held.length > 0 ? (current?.organisationName ?? null) : p.org,
        title: held.length > 0 ? (current?.title ?? null) : p.title,
        circleIds: circlesOf.get(p.id) ?? [],
        lastTouch: last.get(p.id) ?? null,
        birthday: birthdayOf.get(p.id) ?? null,
      },
    }
  })
  type Row = (typeof rows)[number]

  const filters = {
    recent: ({ said }: Row) => said.lastTouch !== null && side.recent(said.lastTouch.at),
    quiet: ({ said }: Row) => said.lastTouch !== null && side.quiet(said.lastTouch.at),
    birthday: ({ said }: Row) =>
      said.birthday !== null && said.birthday.inDays <= BIRTHDAY_SOON_DAYS,
  }
  const found = matching && new Set(matching.map((p) => p.id))
  const kept = rows.filter(
    (r) =>
      (!found || found.has(r.said.id)) &&
      (!asked.touch || filters[asked.touch](r)) &&
      (!asked.birthday || filters.birthday(r)) &&
      (!asked.circle || r.said.circleIds.some((c) => c === asked.circle)),
  )

  const sort = asked.sort ?? (asked.touch ? 'touch' : asked.birthday ? 'birthday' : 'name')
  // Stable over the query's name order, which is what `name` is and what every tie falls back to.
  if (sort === 'touch') {
    kept.sort((a, b) => (b.said.lastTouch?.at ?? '').localeCompare(a.said.lastTouch?.at ?? ''))
  } else if (sort === 'birthday') {
    const days = (r: Row) => r.said.birthday?.inDays ?? Number.MAX_SAFE_INTEGER
    kept.sort((a, b) => days(a) - days(b))
  } else if (sort === 'added') {
    kept.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
  }

  const { offset } = spanOf(asked)
  const { rows: page, page: info } = pageOf(kept.slice(offset, offset + asked.limit + 1), asked)
  return {
    people: page.map((r) => r.said),
    total: kept.length,
    all: rows.length,
    counts: {
      recent: rows.filter(filters.recent).length,
      quiet: rows.filter(filters.quiet).length,
      birthday: rows.filter(filters.birthday).length,
      circles: inCircles.map((c) => ({ id: c.id, count: c.count })),
    },
    page: info,
  }
}
