import { idFrom, noteId } from '@ctws/contracts'
import { dayNoteTitle } from '@ctws/core'
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from 'drizzle-orm'
import { scoped, within } from '../../platform/db/scope'
import { LIKE_ESCAPE, likePattern, textMatches } from '../../platform/db/sql'
import { todayIn } from '../../shell/auth'
import { countWhere, matchingOr, wanted, type Linkable } from '../../shell/links'
import { notes } from './tables'

/** What a text is looked for in. */
const TEXT = ['notes.title', 'notes.body']

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
/**
 * A text that asks for a date: a month, with its day and year if said, or a date in figures, or a
 * day's note's whole name. Any other ("notes", "20") is in every such name by chance.
 */
const ASKS_A_DATE = new RegExp(
  `^(?:(?:notes on )?(?:(?:mon|tues|wednes|thurs|fri|satur|sun)day, )?${MONTH}(?: \\d{1,2}(?:, \\d{4})?)?|\\d{4}-\\d{2}(?:-\\d{2})?)$`,
  'i',
)

/** A day's note's name as `dayNoteTitle` says it, with the year; null for another note. */
const dayName = sql`'Notes on ' || to_char(${notes.day}, 'FMDay, FMMonth FMDD, YYYY')`
/** What a day's note is found by besides its words: its name, and the date short and in figures. */
const dayWords = sql`concat_ws(' | ', ${dayName}, to_char(${notes.day}, 'Mon FMDD, YYYY'), to_char(${notes.day}, 'YYYY-MM-DD'))`

export const noteLinkable: Linkable = {
  type: 'note',
  count: (q, workspaceId, text, also) =>
    countWhere(
      q,
      notes,
      within(scoped(notes, workspaceId), matchingOr(TEXT, text, notes.id, also)),
    ),
  // A day's note is called by its date, and an untitled note on a meeting by the meeting's name
  // (`retitle`), so those find them too: "Atlas weekly" finds the series' notes.
  alsoFound: async (q, workspaceId, text, registry) => {
    const meetings = await registry.of('meeting').rows(q, workspaceId, { text, limit: 50 })
    const found = await q
      .select({ id: notes.id })
      .from(notes)
      .where(
        within(
          scoped(notes, workspaceId),
          or(
            and(
              isNotNull(notes.day),
              sql`${dayWords} ilike ${likePattern(text)} escape ${LIKE_ESCAPE}`,
            ),
            meetings.length === 0
              ? undefined
              : and(
                  isNull(notes.title),
                  eq(notes.anchorType, 'meeting'),
                  inArray(
                    notes.anchorId,
                    meetings.map((m) => m.id),
                  ),
                ),
          )!,
        ),
      )
    return found.map((r) => r.id)
  },
  rows: async (q, workspaceId, want) => {
    const text = 'text' in want ? want.text : ''
    // Asked for by another text, a day's note is ranked by its words, and one that only its name
    // answers comes after all the rest.
    const byWords = text !== '' && !ASKS_A_DATE.test(text.trim())
    const name = sql`coalesce(${notes.title}, left(${notes.body}, 80))`
    const { where, orderBy, limit, offset } = wanted(
      want,
      {
        id: notes.id,
        title: byWords ? name : sql`coalesce(${dayName}, ${name})`,
        text: TEXT,
      },
      [desc(notes.updatedAt), desc(notes.id)],
    )
    const nameOnly = sql`(${notes.day} is not null and not ${textMatches(['notes.body'], text)})`
    const found = await q
      .select({ id: notes.id, title: notes.title, body: notes.body })
      .from(notes)
      .where(within(scoped(notes, workspaceId), where))
      .orderBy(...(byWords ? [nameOnly] : []), ...orderBy)
      .limit(limit)
      .offset(offset)
    return found.map((r) => ({
      type: 'note',
      id: r.id,
      // An untitled note is named by its first line, its Markdown left out.
      title: r.title ?? firstLine(r.body),
    }))
  },
  // A day's note is that day's. An untitled note on one meeting is that meeting's, on that day, as
  // every list calls it ("Atlas weekly, Oct 19"): its name comes from the meetings, through the
  // registry.
  retitle: async (q, workspaceId, rows, registry) => {
    const ids = rows.map((r) => idFrom(noteId, r.id))
    if (ids.length === 0) return rows
    const hung = await q
      .select({
        id: notes.id,
        day: notes.day,
        meetingId: notes.anchorId,
        occurrenceId: notes.occurrenceId,
      })
      .from(notes)
      .where(
        within(
          scoped(notes, workspaceId),
          and(
            inArray(notes.id, ids),
            or(isNotNull(notes.day), and(isNull(notes.title), eq(notes.anchorType, 'meeting'))),
          )!,
        ),
      )
    const named = new Map<string, string>()
    const days = hung.filter((h) => h.day)
    if (days.length > 0) {
      const today = await todayIn(q, workspaceId, registry.now())
      for (const h of days) named.set(h.id, dayNoteTitle(h.day!, today))
    }
    const on = hung.filter((h) => !h.day && h.meetingId && h.occurrenceId)
    if (on.length > 0) {
      const meetingIds = [...new Set(on.map((h) => h.meetingId!))]
      const meetings = await registry
        .of('meeting')
        .rows(q, workspaceId, { ids: meetingIds, limit: meetingIds.length })
      const nameOf = new Map(meetings.map((m) => [m.id, m.title]))
      for (const h of on) {
        const meeting = nameOf.get(h.meetingId!)
        if (meeting) named.set(h.id, `${meeting}, ${monthDay(h.occurrenceId!.slice(0, 10))}`)
      }
    }
    return rows.map((r) => (named.has(r.id) ? { ...r, title: named.get(r.id)! } : r))
  },
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']

/** `Oct 19` from `2026-10-19`, as the web says a day. */
const monthDay = (day: string) =>
  `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`

/** A note's first line without its Markdown: a heading's or a list's marks left out. */
const firstLine = (body: string) =>
  (body.split('\n').find((l) => l.trim() !== '') ?? '')
    .replace(/^#+\s*|^[-*>]\s*|[*_`]/g, '')
    .trim()
    .slice(0, 80) || '(empty note)'
