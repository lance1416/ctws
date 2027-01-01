import { asc, sql } from 'drizzle-orm'
import { scoped, within } from '../../platform/db/scope'
import { excerptFor } from '../links/excerpt'
import {
  countWhere,
  deepText,
  matchingWith,
  wanted,
  withAlso,
  type Linkable,
} from '../links/linkable'
import { projects } from './tables'

/** Projects are the shell's own, one kind of object among the rest. */
/** What a text is looked for in: its name, and, for a search, what it is for. */
const COLUMNS = { text: ['projects.name'], written: ['projects.purpose'] }

export const projectLinkable: Linkable = {
  type: 'project',
  count: (q, { workspaceId }, text, also, notes) =>
    countWhere(
      q,
      projects,
      within(
        scoped(projects, workspaceId),
        withAlso(matchingWith(COLUMNS, text, notes), projects.id, also),
      ),
    ),
  rows: async (q, { workspaceId }, want) => {
    const { where, orderBy, limit, offset, named } = wanted(
      want,
      { id: projects.id, title: projects.name, ...COLUMNS },
      [asc(projects.rank), asc(projects.id)],
    )
    const deep = deepText(want)
    const found = await q
      .select({
        id: projects.id,
        name: projects.name,
        written: deep
          ? sql<string | null>`case when ${named} then null else ${projects.purpose} end`
          : sql<null>`null`,
      })
      .from(projects)
      .where(within(scoped(projects, workspaceId), where))
      .orderBy(...orderBy)
      .limit(limit)
      .offset(offset)
    return found.map((r) => ({
      type: 'project',
      id: r.id,
      title: r.name,
      ...(deep ? { excerpt: excerptFor([r.written], deep) } : {}),
    }))
  },
}
