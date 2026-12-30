import { messageName } from '@ctws/core'
import { desc, or, sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { rowsOf } from '../../platform/db/raw'
import { scoped, within } from '../../platform/db/scope'
import { likePattern, LIKE_ESCAPE, saysMatch } from '../../platform/db/sql'
import {
  countWhere,
  deepText,
  excerptFor,
  matchingOr,
  matchingWith,
  wanted,
  withAlso,
  type Linkable,
} from '../../shell/links'
import { messagesNaming } from './naming'
import { lastMessageWith, nextFollowUpAbout, turnsIn } from './next'
import { partyNamer } from './names'
import { communicationsOf } from './queries'
import { communications } from './tables'
import { threadMates } from './thread'

/** What a text is looked for in: what it is called by, and what it says. */
const COLUMNS = { text: ['communications.subject'], written: ['communications.body'] }

/** What a picker finds by `text`; every message for none. */
const picked = (text: string, also: readonly string[] = []): SQL | undefined =>
  text === ''
    ? undefined
    : or(matchingOr(COLUMNS.text, text, communications.id, also), saysMatch(COLUMNS.written, text))

/** The most people or organisations a text is followed to. */
const NAMED = 500

export const communicationLinkable: Linkable = {
  type: 'communication',
  same: threadMates,
  endsAlone: true,
  // Found by who it was with too: an address, or a person's or organisation's name.
  alsoFound: async (q, workspaceId, text, registry) => {
    const named: string[] = []
    for (const type of ['person', 'organisation'] as const) {
      const found = await registry.of(type).rows(q, workspaceId, { text, limit: NAMED })
      named.push(...found.map((thing) => thing.id))
    }
    const pattern = likePattern(text)
    const byName =
      named.length === 0
        ? sql``
        : sql`or p.party_id in (${sql.join(
            named.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`
    const result = await q.execute(sql`
      select distinct c.id::text as id
      from communications c
      join communication_parties p on p.communication_id = c.id
      where ${scoped(communications, workspaceId, 'c')}
        and (p.address ilike ${pattern} escape ${LIKE_ESCAPE}
          or p.label ilike ${pattern} escape ${LIKE_ESCAPE} ${byName})`)
    return rowsOf(result, z.object({ id: z.string() })).map((r) => r.id)
  },
  count: (q, workspaceId, text, also, notes) =>
    countWhere(
      q,
      communications,
      within(
        scoped(communications, workspaceId),
        notes
          ? withAlso(matchingWith(COLUMNS, text, notes), communications.id, also)
          : picked(text, also),
      ),
    ),
  rows: async (q, workspaceId, want) => {
    const deep = deepText(want)
    const { where, orderBy, limit, offset, named } = wanted(
      want,
      {
        id: communications.id,
        title: communications.subject,
        ...COLUMNS,
        ...(!deep && 'text' in want ? { called: picked(want.text, want.also) } : {}),
      },
      [desc(communications.occurredAt), desc(communications.id)],
    )
    const found = await q
      .select({
        id: communications.id,
        subject: communications.subject,
        direction: communications.direction,
        channel: communications.channel,
        occurredAt: communications.occurredAt,
        written: deep
          ? sql<string | null>`case when ${named} then null else ${communications.body} end`
          : sql<null>`null`,
      })
      .from(communications)
      .where(within(scoped(communications, workspaceId), where))
      .orderBy(...orderBy)
      .limit(limit)
      .offset(offset)
    return found.map((r) => ({
      type: 'communication',
      id: r.id,
      title: r.subject ?? '',
      direction: r.direction,
      channel: r.channel,
      occurredAt: r.occurredAt.toISOString(),
      ...(deep ? { excerpt: excerptFor([r.written], deep) } : {}),
    }))
  },
  // One without a subject goes by what it was and who with: "Call with Lena".
  retitle: async (q, workspaceId, rows, registry) => {
    const unnamed = await communicationsOf(
      q,
      workspaceId,
      rows.filter((r) => r.title === '').map((r) => r.id),
    )
    if (unnamed.length === 0) return rows
    const name = await partyNamer(registry, q, workspaceId, unnamed)
    const named = new Map<string, string>(
      unnamed.map((m) => [m.id, messageName({ ...m, parties: name(m.parties) })]),
    )
    return rows.map((r) => (named.has(r.id) ? { ...r, title: named.get(r.id)! } : r))
  },
  nextAbout: nextFollowUpAbout,
  lastAbout: lastMessageWith,
  namedIn: messagesNaming,
  turnsIn,
}
