import { desc, sql } from 'drizzle-orm'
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
import { instantOf } from '../../platform/zone'
import { partsOf } from './parts'
import { meetingsNaming } from './naming'
import { comingMeetingWith, lastMeetingWith, nextMeetingAbout } from './next'
import { meetings } from './tables'

/** What a text is looked for in: its name, and, for a search, its note and its place. */
const COLUMNS = { text: ['meetings.title'], written: ['meetings.note', 'meetings.location'] }

export const meetingLinkable: Linkable = {
  type: 'meeting',
  same: partsOf,
  count: (q, { workspaceId }, text, also, notes) =>
    countWhere(
      q,
      meetings,
      within(
        scoped(meetings, workspaceId),
        withAlso(matchingWith(COLUMNS, text, notes), meetings.id, also),
      ),
    ),
  rows: async (q, { workspaceId }, want) => {
    const { where, orderBy, limit, offset, named } = wanted(
      want,
      { id: meetings.id, title: meetings.title, ...COLUMNS },
      // Latest start first; a series shows once, since this is the series table.
      [desc(meetings.startsLocal), desc(meetings.id)],
    )
    const deep = deepText(want)
    const unnamed = (column: typeof meetings.note | typeof meetings.location) =>
      deep ? sql<string | null>`case when ${named} then null else ${column} end` : sql<null>`null`
    const found = await q
      .select({
        id: meetings.id,
        title: meetings.title,
        startsLocal: meetings.startsLocal,
        timeZone: meetings.timeZone,
        note: unnamed(meetings.note),
        location: unnamed(meetings.location),
      })
      .from(meetings)
      .where(within(scoped(meetings, workspaceId), where))
      .orderBy(...orderBy)
      .limit(limit)
      .offset(offset)
    // The series' own start: an edge is to the series, not to one occurrence.
    return found.map((r) => ({
      type: 'meeting',
      id: r.id,
      title: r.title,
      startsAt: instantOf(r.startsLocal, r.timeZone).toISOString(),
      timeZone: r.timeZone,
      ...(deep ? { excerpt: excerptFor([r.note, r.location], deep) } : {}),
    }))
  },
  nextAbout: nextMeetingAbout,
  lastAbout: lastMeetingWith,
  namedIn: meetingsNaming,
  comingWith: comingMeetingWith,
}
