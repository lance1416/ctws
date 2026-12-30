import { idFrom, noteId, type WorkspaceId } from '@ctws/contracts'
import { dayNoteTitle, firstLine } from '@ctws/core'
import { and, desc, eq, inArray, isNotNull, isNull, or, sql, type SQL } from 'drizzle-orm'
import { scoped, within } from '../../platform/db/scope'
import {
  LIKE_ESCAPE,
  likePattern,
  textMatches,
  wordsMatch,
  writtenMatches,
} from '../../platform/db/sql'
import { todayIn } from '../../shell/auth'
import {
  countWhere,
  deepText,
  excerptFor,
  matchingOr,
  wanted,
  type Linkable,
} from '../../shell/links'
import { notes } from './tables'

/** What a picker looks for a text in. */
const TEXT = ['notes.title', 'notes.body']
/** For a search a note's title is its name, and its body what is written. */
const SEARCHED = { text: ['notes.title'], written: ['notes.body'] }

const MONTH =
  '(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)'
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
/** As a day's note's name starts: its "Notes on", and its weekday. */
const NAMED = '(?:notes on )?(?:(mon|tues|wednes|thurs|fri|satur|sun)day, )?'
const NTH = '(?:st|nd|rd|th)?'

/** A day in full: the month first, the day first, or in figures. */
const MONTH_FIRST = new RegExp(`^${NAMED}(${MONTH})\\.? (\\d{1,2})${NTH}(?:,? (\\d{4}))?$`, 'i')
const DAY_FIRST = new RegExp(`^(\\d{1,2})${NTH} (${MONTH})\\.?(?:,? (\\d{4}))?$`, 'i')
const IN_FIGURES = /^(\d{4})-(\d{1,2})-(\d{1,2})$/

/**
 * A text that asks for more than one date: a month, or one of a year in figures. Any other
 * ("notes", "20") is in every day's name by chance.
 */
const ASKS_A_MONTH = new RegExp(`^(?:${NAMED}${MONTH}|\\d{4}-\\d{2})$`, 'i')

/**
 * What a day's note of the day `text` asks for in full meets, whatever the year where none is
 * said; null for any other text. Its name is not searched then: "Dec 2" is in "Dec 22".
 */
function dayAsked(text: string): SQL | null {
  const t = text.trim()
  const figures = IN_FIGURES.exec(t)
  const monthFirst = MONTH_FIRST.exec(t)
  const dayFirst = DAY_FIRST.exec(t)
  const said = figures
    ? { year: figures[1], month: Number(figures[2]), day: figures[3] }
    : monthFirst
      ? {
          weekday: monthFirst[1],
          month: monthOf(monthFirst[2]!),
          day: monthFirst[3],
          year: monthFirst[4],
        }
      : dayFirst
        ? { day: dayFirst[1], month: monthOf(dayFirst[2]!), year: dayFirst[3] }
        : null
  if (!said) return null
  return and(
    sql`to_char(${notes.day}, 'FMMM-FMDD') = ${`${said.month}-${Number(said.day)}`}`,
    said.year ? sql`to_char(${notes.day}, 'YYYY') = ${said.year}` : undefined,
    'weekday' in said && said.weekday
      ? sql`to_char(${notes.day}, 'FMDay') ilike ${`${said.weekday}day`}`
      : undefined,
  )!
}

/** 1 to 12, from a month's name or the start of it. */
const monthOf = (name: string) =>
  MONTHS.findIndex((m) => m.toLowerCase() === name.slice(0, 3).toLowerCase()) + 1

/** A day's note's name as `dayNoteTitle` says it, with the year; null for another note. */
const dayName = sql`'Notes on ' || to_char(${notes.day}, 'FMDay, FMMonth FMDD, YYYY')`
/** What a day's note is found by besides its words: its name, and the date short and in figures. */
const dayWords = sql`concat_ws(' | ', ${dayName}, to_char(${notes.day}, 'Mon FMDD, YYYY'), to_char(${notes.day}, 'YYYY-MM-DD'))`

/** Whether a day's note is called by `text`: the day it asks for in full, or part of its name. */
export const dayNamed = (text: string): SQL =>
  dayAsked(text) ??
  sql`(${notes.day} is not null and ${dayWords} ilike ${likePattern(text)} escape ${LIKE_ESCAPE})`

/**
 * The day of the occurrence a note is on, as "Oct 5, 2026". Read from its digits, not as a date: a
 * day that does not exist would fail the whole search.
 */
const occurrenceDay = sql`concat(
  (array[${sql.join(
    MONTHS.map((m) => sql`${m}`),
    sql`, `,
  )}]::text[])[substr(${notes.occurrenceId}, 6, 2)::int],
  ' ', substr(${notes.occurrenceId}, 9, 2)::int, ', ', left(${notes.occurrenceId}, 4))`

/** Whether an untitled note is called by `text` for its meeting: "Atlas weekly, Oct 5, 2026". */
export const meetingNamed = (text: string, workspaceId: WorkspaceId): SQL =>
  sql`(${notes.title} is null and ${notes.anchorType} = 'meeting' and exists (
    select 1 from meetings m
    where m.id = ${notes.anchorId} and m.workspace_id = ${workspaceId} and m.deleted_at is null
      and concat_ws(', ', m.title, ${occurrenceDay}) ilike ${likePattern(text)} escape ${LIKE_ESCAPE}))`

/** Whether a note says `text`: as it is stored, an address too, or as it is read. */
const says = (text: string): SQL =>
  // One plain word reads as it is stored.
  /^[a-z0-9]*$/i.test(text)
    ? textMatches(['notes.body'], text)
    : wordsMatch(sql`${notes.body}`, text, true)

/** What a picker finds by `text`; every note for none. */
const picked = (text: string, also: readonly string[] = []): SQL | undefined =>
  text === '' ? undefined : or(matchingOr(['notes.title'], text, notes.id, also), says(text))

export const noteLinkable: Linkable = {
  type: 'note',
  count: (q, workspaceId, text, also, search) =>
    countWhere(
      q,
      notes,
      within(
        scoped(notes, workspaceId),
        search && text !== ''
          ? or(
              matchingOr(SEARCHED.text, text, notes.id, also),
              writtenMatches(SEARCHED.written, text),
            )
          : picked(text, also),
      ),
    ),
  // A day's note is called by its date, and an untitled note on a meeting by the meeting's name
  // (`retitle`), so those find them too: "Atlas weekly" finds the series' notes.
  alsoFound: async (q, workspaceId, text) => {
    const found = await q
      .select({ id: notes.id })
      .from(notes)
      .where(
        within(scoped(notes, workspaceId), or(dayNamed(text), meetingNamed(text, workspaceId))!),
      )
    return found.map((r) => r.id)
  },
  rows: async (q, workspaceId, want) => {
    const text = 'text' in want ? want.text : ''
    // Asked for by another text, a day's note is ranked by its words, and one that only its name
    // answers comes after all the rest.
    const asked = dayAsked(text)
    const byWords = text !== '' && !asked && !ASKS_A_MONTH.test(text.trim())
    const name = sql`coalesce(${notes.title}, left(${notes.body}, 80))`
    // For a search, a note's name is its title, or its first line where it has none; a day's
    // note is called by its date, which counts where a date was asked for.
    const deep = deepText(want)
    const dated = byWords
      ? sql`false`
      : sql`${dayWords} ilike ${likePattern(deep)} escape ${LIKE_ESCAPE}`
    const also = 'text' in want ? (want.also ?? []) : []
    const byName = sql`case when ${notes.day} is null
      then ${textMatches(['notes.title'], deep)} or (${notes.title} is null and ${startsLine(deep)})
      else ${dated} end ${also.length > 0 ? sql`or ${inArray(notes.id, [...also.map((id) => idFrom(noteId, id))])}` : sql``}`
    const { where, orderBy, limit, offset, named } = wanted(
      want,
      {
        id: notes.id,
        title: byWords ? name : sql`coalesce(${dayName}, ${name})`,
        ...(deep ? { ...SEARCHED, named: byName } : { text: TEXT, called: picked(text, also) }),
      },
      [desc(notes.updatedAt), desc(notes.id)],
    )
    const nameOnly = sql`(${notes.day} is not null and not ${says(text)})`
    const found = await q
      .select({
        id: notes.id,
        title: notes.title,
        body: notes.body,
        named,
      })
      .from(notes)
      .where(within(scoped(notes, workspaceId), where))
      // The day asked for first, its newest year before the others: false sorts before true.
      .orderBy(
        ...(asked
          ? [sql`${asked} is not true`, sql`case when ${asked} then ${notes.day} end desc`]
          : []),
        ...(byWords ? [nameOnly] : []),
        ...orderBy,
      )
      .limit(limit)
      .offset(offset)
    return found.map((r) => {
      // An untitled note is named by its first line, its Markdown left out.
      const line = r.title === null ? firstLine(r.body) : undefined
      // Words of that line past where the name is cut do not show in it.
      const isCut = line !== undefined && line.length > 80
      return {
        type: 'note',
        id: r.id,
        title: r.title ?? (line?.slice(0, 80) || '(empty note)'),
        ...(deep && (!r.named || isCut) ? { excerpt: excerptFor([r.body], deep) } : {}),
      }
    })
  },
  // A day's note is that day's. An untitled note on one meeting is that meeting's, on that day, as
  // every list calls it ("Atlas weekly, Oct 19"): its name comes from the meetings, through the
  // registry. One whose meeting was deleted keeps the day it was of.
  retitle: async (q, workspaceId, rows, registry) => {
    const ids = rows.map((r) => idFrom(noteId, r.id))
    if (ids.length === 0) return rows
    const hung = await q
      .select({
        id: notes.id,
        day: notes.day,
        meetingId: notes.anchorId,
        occurrenceId: notes.occurrenceId,
        heldAt: notes.heldAt,
      })
      .from(notes)
      .where(
        within(
          scoped(notes, workspaceId),
          and(
            inArray(notes.id, ids),
            or(
              isNotNull(notes.day),
              and(isNull(notes.title), eq(notes.anchorType, 'meeting')),
              and(isNull(notes.title), isNull(notes.anchorType), isNotNull(notes.heldAt)),
            ),
          )!,
        ),
      )
    const named = new Map<string, string>()
    const days = hung.filter((h) => h.day)
    if (days.length > 0) {
      const today = await todayIn(q, workspaceId, registry.now())
      for (const h of days) named.set(h.id, dayNoteTitle(h.day!, today))
    }
    for (const h of hung.filter((h) => h.heldAt && !h.meetingId)) {
      const own = rows.find((r) => r.id === h.id)!.title
      named.set(h.id, `${own}, ${monthDay(await todayIn(q, workspaceId, h.heldAt!))}`)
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

/** Whether the first line with words in it, an untitled note's name, has `text`. */
const startsLine = (text: string): SQL =>
  wordsMatch(sql`left(split_part(ltrim(${notes.body}, E' \\t\\r\\n'), E'\\n', 1), 300)`, text)

/** `Oct 19` from `2026-10-19`, as the web says a day. */
const monthDay = (day: string) =>
  `${MONTHS[Number(day.slice(5, 7)) - 1]} ${Number(day.slice(8, 10))}`
