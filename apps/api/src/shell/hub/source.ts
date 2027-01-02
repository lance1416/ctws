import type {
  CalendarEntry,
  MyWork,
  ReadyTaskResponse,
  TodayTaskResponse,
  UserId,
} from '@ctws/contracts'
import type { Queryable } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'

/** The person whose day it is, in one of their workspaces. */
export type Mine = Actor & { by: UserId }

type Range = { from: string; to: string }

/**
 * What the modules know of a person's day. Each reads the one workspace it is given: of a private
 * one all, of a team only what is the person's.
 */
export type HubSource = {
  today: (q: Queryable, at: Mine) => Promise<TodayTaskResponse[]>
  /** With when the person was given each that is new to them. */
  ready: (q: Queryable, at: Mine) => Promise<(ReadyTaskResponse & { newSince: string | null })[]>
  /** Tasks and meetings on their days. */
  tasks: (q: Queryable, at: Mine, range: Range) => Promise<CalendarEntry[]>
  meetings: (q: Queryable, at: Mine, range: Range) => Promise<CalendarEntry[]>
  /** What the person did in a team. */
  work: (q: Queryable, at: Mine, range: Range) => Promise<MyWork>
  /** The leaves the person finished each week, newest first. */
  weeks: (q: Queryable, at: Mine) => Promise<{ from: string; finished: number }[]>
}
