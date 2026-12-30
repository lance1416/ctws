import type { LinkRegistry } from './registry'
import {
  type Channel,
  type CommunicationId,
  type CommunicationThreadId,
  type LastExchange,
  type MeetingId,
  type FoundThing,
  type LinkCandidate,
  type NextAbout,
  type ObjectType,
  type ProjectId,
  type ProjectStanding,
  type WorkspaceId,
} from '@ctws/contracts'
import { asc, inArray, or, sql, type SQL } from 'drizzle-orm'
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core'
import type { Queryable, Tx } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'
import { matchTier, textMatches, writtenMatches } from '../../platform/db/sql'

/**
 * How a module names its own objects for the shell, which owns the edges but not the tables at
 * either end of them.
 */
export type Linkable = {
  /** Which kind of object this names; exactly one module answers for each. */
  type: ObjectType
  /**
   * For a kind where one thing to a person can be several rows (a series changed from a date on):
   * the ids of the rows of the one `id` is of. What is related to any of them is its.
   */
  same?: (q: Queryable, workspaceId: WorkspaceId, id: string) => Promise<string[]>
  /**
   * Each of `same` is deleted by itself, and while others are left what a person has put on it
   * goes to one of them.
   */
  endsAlone?: true
  /**
   * For a kind whose things take others with them when deleted (a task its subtasks), those
   * others of one of them.
   */
  takes?: (
    q: Queryable,
    workspaceId: WorkspaceId,
    id: string,
  ) => Promise<{ type: ObjectType; id: string }[]>
  /**
   * The module's objects by id or by text, in one batch, named with the facts their kind shows.
   * What the workspace cannot see is left out, and the shell drops the edges that pointed at it.
   * A search of what is written too (`notes`) answers an excerpt where the name does not match.
   */
  rows: (q: Queryable, workspaceId: WorkspaceId, want: Want) => Promise<FoundThing[]>
  /**
   * Names its rows by what another module knows, once `rows` has found them (a note on a meeting
   * is that meeting's, on that day). Given the registry, so no module reads another's
   * tables; every caller of `rows` through the registry gets the names.
   */
  retitle?: (
    q: Queryable,
    workspaceId: WorkspaceId,
    rows: LinkCandidate[],
    registry: LinkRegistry,
  ) => Promise<LinkCandidate[]>
  /**
   * How many of them a text matches, as `rows` would find them all: search's totals.
   * `also` are found whatever their text, as `alsoFound` gave them.
   */
  count: (
    q: Queryable,
    workspaceId: WorkspaceId,
    text: string,
    also?: readonly string[],
    /** Counted as found with `Want.notes`. */
    notes?: boolean,
  ) => Promise<number>
  /**
   * Its own things a text finds through what another module names (a note on a meeting is found
   * by the meeting's name, as it is called by it), by id. The registry asks before every
   * search by text and passes them to `rows` and `count` as `also`.
   */
  alsoFound?: (
    q: Queryable,
    workspaceId: WorkspaceId,
    text: string,
    registry: LinkRegistry,
  ) => Promise<string[]>
  /**
   * For a module with things still to come, its part of what comes next about each of these other
   * things, by their id: a meeting's next occurrence, a reply's follow-up day. What is
   * related to a thing outright counts wherever it is filed; what is only inferred through a person
   * counts when it is filed under `projectId`. Things with nothing next are left out.
   */
  nextAbout?: (
    q: Queryable,
    workspaceId: WorkspaceId,
    about: readonly { type: ObjectType; id: string }[],
    at: NextAt,
  ) => Promise<Map<string, NextAbout>>
  /**
   * For a module whose things are exchanges, the latest of its own with each of these people or
   * organisations by their id, up to `now`: a message, a meeting together. None, not a key.
   */
  lastAbout?: (
    q: Queryable,
    workspaceId: WorkspaceId,
    about: readonly string[],
    now: Date,
    whom: Whom,
  ) => Promise<Map<string, Exchange>>
  /**
   * For a module whose things name people or organisations (an attendee, a party), how many of
   * them name this one. Deleting it takes it off them, and they stay.
   */
  namedIn?: (
    q: Queryable,
    workspaceId: WorkspaceId,
    who: { type: ObjectType; ids: readonly string[] },
  ) => Promise<number>
  /**
   * For a module whose things are held on a day, the soonest of its own still to begin with each
   * of these people or organisations, by the rule of `lastAbout`. None, not a key.
   */
  comingWith?: (
    q: Queryable,
    workspaceId: WorkspaceId,
    about: readonly string[],
    now: Date,
    whom: Whom,
  ) => Promise<Map<string, Coming>>
  /**
   * For a module whose things are exchanges in threads, whose turn it is today in each of these
   * threads, and its day, by its id. Nobody's, not a key.
   */
  turnsIn?: (
    q: Queryable,
    workspaceId: WorkspaceId,
    threads: readonly CommunicationThreadId[],
    at: { now: Date; timezone: string },
  ) => Promise<Map<string, TurnIn>>
  /**
   * For a module whose things sit in projects at a stage, where each of these other things stands:
   * by their id, a project each, through a thing of its own related to it, the
   * most recently staged first. None, not a key.
   */
  standingOf?: (
    q: Queryable,
    workspaceId: WorkspaceId,
    about: readonly string[],
  ) => Promise<Map<string, ProjectStanding[]>>
  /**
   * The other names one of its things goes by, besides its title: a person's "Mira" beside "Mira
   * Chen". Text naming it by any of them is found as naming it.
   */
  otherNames?: (q: Queryable, workspaceId: WorkspaceId, id: string) => Promise<string[]>
  /** For a kind with email addresses, the ids of those that have this one. */
  byEmail?: (q: Queryable, workspaceId: WorkspaceId, address: string) => Promise<string[]>
  /** For a kind with email addresses, gives one of its things this one, if it has it not. */
  addEmail?: (tx: Tx, actor: Actor, id: string, address: string) => Promise<void>
}

/**
 * Whose last exchange is asked. An organisation's is also one with whoever had a role there at the
 * time, by the months of the account's calendar.
 */
export type Whom = { type: 'person' } | { type: 'organisation'; timezone: string }

/** An occurrence of a meeting still to begin. */
export type Coming = { meetingId: MeetingId; recurrenceId: string; title: string; startsAt: Date }

/** Whose turn it is in a thread, its last message's channel, and the day of it if one was said. */
export type TurnIn = { turn: 'them' | 'me'; channel: Channel; followUpOn: string | null }

/** An exchange, and where it is: the message, or the occurrence of the meeting. */
export type Exchange = LastExchange & {
  of:
    | { type: 'communication'; id: CommunicationId; threadId: CommunicationThreadId }
    | { type: 'meeting'; id: MeetingId; recurrenceId: string }
}

/** When, and from which project, what comes next is asked. */
export type NextAt = { now: Date; projectId: ProjectId }

/**
 * These ids, at most `limit` of them by title, or a text match with the likely few first; empty
 * text asks for those alone.
 */
export type Want =
  | { ids: readonly string[]; limit: number }
  | {
      text: string
      limit: number
      offset?: number
      also?: readonly string[]
      /** Opened lately, newest first: first among equally good matches. */
      recent?: readonly string[]
      /**
       * Search looks in what is written on things too (notes, a meeting's place); a picker
       * asks by name alone.
       */
      notes?: boolean | undefined
    }

/** A module's columns, as a `Want` reads them. */
type Columns = {
  id: AnyPgColumn
  /** What its rows are sorted by when they are asked for by id. */
  title: SQL | AnyPgColumn
  /** What a text match looks in, as `table.column`: what the thing is called by. */
  text: readonly string[]
  /** Its Markdown besides, which only a search looks in (`Want.notes`). */
  written?: readonly string[]
  /** What a text matches, where `text` alone does not say it. */
  called?: SQL | undefined
  /** What else counts as a match by name, where `text` alone does not say it. */
  named?: SQL
  /** True for a row another of its names starts with the text (a person's alias). */
  alsoStarts?: (text: string) => SQL
}

/** By title, by code point as an object page lists them, then by id. */
const byTitle = (title: SQL | AnyPgColumn, id: AnyPgColumn): SQL[] => [
  sql`${title} collate "C"`,
  asc(id),
]

/** The text of a search of what is written too; '' for any other question. */
export const deepText = (want: Want): string => ('text' in want && want.notes ? want.text : '')

/**
 * The where-clause, order and limit for a `Want`. By id the rows come `byTitle`; by text the
 * module's `likely` order puts the few most wanted first. `named` is true of a row whose name
 * answers: those come before the rest, and the rest say why with an excerpt.
 */
export function wanted(
  want: Want,
  columns: Columns,
  likely: readonly SQL[],
): {
  where: SQL | undefined
  orderBy: SQL[]
  limit: number
  offset: number
  named: SQL<boolean>
} {
  if ('ids' in want) {
    return {
      where: inArray(columns.id, [...want.ids]),
      orderBy: byTitle(columns.title, columns.id),
      limit: want.limit,
      offset: 0,
      named: sql<boolean>`true`,
    }
  }
  const called = columns.called ?? matchingOr(columns.text, want.text, columns.id, want.also)
  const deep = deepText(want)
  const written = deep && columns.written ? writtenMatches(columns.written, deep) : undefined
  const byName = columns.named ?? called
  return {
    where: written ? or(called, written) : called,
    orderBy: [
      // Every name before any note: false sorts before true.
      ...(written ? [sql`(${byName}) is not true`] : []),
      // Then those it starts, those a word of starts, and the rest; each the module's way.
      ...(want.text === ''
        ? []
        : [matchTier(columns.title, want.text, columns.alsoStarts?.(want.text))]),
      ...(want.recent?.length
        ? [
            sql`array_position(array[${sql.join(
              want.recent.map((id) => sql`${id}`),
              sql`, `,
            )}]::uuid[], ${columns.id}) nulls last`,
          ]
        : []),
      ...likely,
    ],
    limit: want.limit,
    offset: want.offset ?? 0,
    named: byName ? sql<boolean>`coalesce(${byName}, false)` : sql<boolean>`true`,
  }
}

/** What a text matches in these columns: everything for no text. `count` and `rows` share it. */
export const matching = (text: readonly string[], words: string): SQL | undefined =>
  words === '' ? undefined : textMatches(text, words)

/** `matching`, and these ids too: what another module's names found (`alsoFound`). */
export const matchingOr = (
  text: readonly string[],
  words: string,
  id: AnyPgColumn,
  also: readonly string[] = [],
): SQL | undefined =>
  words === '' || also.length === 0
    ? matching(text, words)
    : or(textMatches(text, words), inArray(id, [...also]))

/** `where`, or one of these ids: what was found by something the thing carries. */
export const withAlso = (
  where: SQL | undefined,
  id: AnyPgColumn,
  also: readonly string[] = [],
): SQL | undefined =>
  where === undefined || also.length === 0 ? where : or(where, inArray(id, [...also]))

/** `matching`, and what is written too where a search asks: `count`'s side of `wanted`. */
export const matchingWith = (
  columns: { text: readonly string[]; written: readonly string[] },
  words: string,
  notes: boolean | undefined,
): SQL | undefined =>
  notes && words !== ''
    ? or(matching(columns.text, words), writtenMatches(columns.written, words))
    : matching(columns.text, words)

/** How many rows of `from` meet `where`: a kind's total for search. */
export async function countWhere(
  q: Queryable,
  from: PgTable,
  where: SQL | undefined,
): Promise<number> {
  const [row] = await q
    .select({ n: sql<number>`count(*)::int` })
    .from(from)
    .where(where)
  return row?.n ?? 0
}
