import {
  NO_ACCOUNT,
  TRACED,
  type TracedAccount,
  type TraceQuery,
  type TraceResponse,
  type UserId,
} from '@ctws/contracts'
import { and, desc, eq, gte, inArray, isNull, or, sql } from 'drizzle-orm'
import type { Queryable } from '../../platform/db/client'
import { keyedPageOf, keyedSpan, type PageAsked } from '../../platform/db/page'
import { textMatches } from '../../platform/db/sql'
import { nameForOthers } from '../auth/profile'
import { users, workspaces } from '../auth/tables'
import { keptOf, traceSince } from './store'
import { traceLines } from './tables'

type Accounts = ReadonlyMap<UserId, TracedAccount>

/** Every account that a line names, by what it is called now; one that is gone has no name. */
async function accountsIn(q: Queryable, ids: readonly UserId[]): Promise<Accounts> {
  const rows = await q
    .select({
      id: users.id,
      email: users.email,
      givenName: users.givenName,
      middleName: users.middleName,
      familyName: users.familyName,
    })
    .from(users)
    .where(inArray(users.id, [...ids]))
  const there = new Map(
    rows.map(({ id, email, ...name }) => [id, { id, email, name: nameForOthers(name) }]),
  )
  return new Map(ids.map((id) => [id, there.get(id) ?? { id, email: null, name: null }]))
}

const isCalled = (text: string) => {
  const sought = text.toLowerCase()
  return ({ name, email }: TracedAccount) =>
    [name, email].some((said) => said?.toLowerCase().includes(sought))
}

/** The lines of the last days for the admin, with the numbers that the page's filters show. */
export async function readTrace(
  q: Queryable,
  { now, zone }: { now: Date; zone: string },
  asked: PageAsked & Pick<TraceQuery, 'q' | 'what' | 'account'>,
): Promise<TraceResponse> {
  const isKept = gte(traceLines.at, traceSince(now))
  const n = sql<number>`count(*)::int`
  const counted = await q
    .select({ what: traceLines.what, userId: traceLines.userId, n })
    .from(traceLines)
    .where(isKept)
    .groupBy(traceLines.what, traceLines.userId)
  const abouts = await q.selectDistinct({ id: traceLines.aboutId }).from(traceLines).where(isKept)
  const sum = (of: typeof counted) => of.reduce((all, one) => all + one.n, 0)
  const doers = [...new Set(counted.map((one) => one.userId))]
  const accounts = await accountsIn(q, [
    ...new Set([...doers, ...abouts.map((one) => one.id)].filter((id) => id !== null)),
  ])

  const called = asked.q ? [...accounts.values()].filter(isCalled(asked.q)).map((a) => a.id) : []
  const meets = and(
    isKept,
    asked.what ? eq(traceLines.what, asked.what) : undefined,
    asked.account === undefined
      ? undefined
      : asked.account === NO_ACCOUNT
        ? isNull(traceLines.userId)
        : eq(traceLines.userId, asked.account),
    asked.q
      ? or(
          textMatches(['trace_lines.address'], asked.q),
          inArray(traceLines.userId, called),
          inArray(traceLines.aboutId, called),
        )
      : undefined,
  )
  const { limit, after } = keyedSpan(asked, { at: traceLines.at, id: traceLines.id })
  const rows = await q
    .select({ line: traceLines, team: { name: workspaces.name, color: workspaces.color } })
    .from(traceLines)
    .leftJoin(workspaces, eq(workspaces.id, traceLines.teamId))
    .where(and(meets, after))
    .orderBy(desc(traceLines.at), desc(traceLines.id))
    .limit(limit)
  // Grouped by its place, as the zone is another parameter each time it is named.
  const days = await q
    .select({ day: sql<string>`(${traceLines.at} at time zone ${zone})::date`, count: n })
    .from(traceLines)
    .where(meets)
    .groupBy(sql`1`)
    .orderBy(sql`1 desc`)

  const page = keyedPageOf(rows, asked, ({ line }) => line)
  const accountOf = (id: UserId | null) => (id && accounts.get(id)) || null
  return {
    lines: page.rows.map(({ line: { userId, aboutId, teamId, at, ...line }, team }) => ({
      ...line,
      at: at.toISOString(),
      account: accountOf(userId),
      about: accountOf(aboutId),
      team: teamId && { id: teamId, name: team?.name ?? null, color: team?.color ?? null },
    })),
    total: days.reduce((all, one) => all + one.count, 0),
    all: sum(counted),
    whats: TRACED.flatMap((what) => {
      const count = sum(counted.filter((one) => one.what === what))
      return count > 0 ? [{ what, count }] : []
    }),
    accounts: doers.map((id) => ({
      account: accountOf(id),
      count: sum(counted.filter((one) => one.userId === id)),
    })),
    days,
    isFull: counted.some((one) => one.n >= keptOf(one.what, one.userId)),
    page: page.page,
  }
}
