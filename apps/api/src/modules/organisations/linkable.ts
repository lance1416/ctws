import { asc, sql } from 'drizzle-orm'
import { scoped, within } from '../../platform/db/scope'
import {
  countWhere,
  deepText,
  excerptFor,
  matchingWith,
  withAlso,
  wanted,
  type Linkable,
} from '../../shell/links'
import { organisations } from './tables'

/** What a text is looked for in: what it is called by, and, for a search, its note. */
const COLUMNS = {
  text: ['organisations.name', 'organisations.type'],
  written: ['organisations.note'],
}

export const organisationLinkable: Linkable = {
  type: 'organisation',
  count: (q, { workspaceId }, text, also, notes) =>
    countWhere(
      q,
      organisations,
      within(
        scoped(organisations, workspaceId),
        withAlso(matchingWith(COLUMNS, text, notes), organisations.id, also),
      ),
    ),
  rows: async (q, { workspaceId }, want) => {
    const { where, orderBy, limit, offset, named } = wanted(
      want,
      { id: organisations.id, title: organisations.name, ...COLUMNS },
      [asc(organisations.name), asc(organisations.id)],
    )
    const deep = deepText(want)
    const found = await q
      .select({
        id: organisations.id,
        name: organisations.name,
        type: organisations.type,
        written: deep
          ? sql<string | null>`case when ${named} then null else ${organisations.note} end`
          : sql<null>`null`,
      })
      .from(organisations)
      .where(within(scoped(organisations, workspaceId), where))
      .orderBy(...orderBy)
      .limit(limit)
      .offset(offset)
    return found.map((r) => ({
      type: 'organisation',
      id: r.id,
      title: r.name,
      organisationType: r.type,
      ...(deep ? { excerpt: excerptFor([r.written], deep) } : {}),
    }))
  },
}
