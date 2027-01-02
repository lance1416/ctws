import type { ReadyTaskResponse, TodayTaskResponse } from '@ctws/contracts'

/*
 * The order of lists that were read of one workspace after the other. Each sort keeps what it
 * cannot tell apart as it came: the private rows in their own order, then those of each team.
 */

type TodayRow = Pick<TodayTaskResponse, 'segment' | 'dueAt' | 'updatedAt'>
type ReadyRow = Pick<ReadyTaskResponse, 'scheduledOn' | 'dueAt'> & {
  /** When the person was given it; null once they know of it. */
  newSince: string | null
}

/** Days or instants, each written one way, the soonest first and those without one last. */
const soonest = (a: string | null, b: string | null): number =>
  a === b ? 0 : a === null ? 1 : b === null ? -1 : a < b ? -1 : 1
/** The latest first, and those without one last. */
const latest = (a: string | null, b: string | null): number =>
  a === null || b === null ? soonest(a, b) : soonest(b, a)

const PARTS: readonly TodayRow['segment'][] = ['overdue', 'today', 'in_progress']

/** The parts of Today as they are in one workspace, and inside each what one sorts by. */
export const joinToday = <T extends TodayRow>(rows: readonly T[]): T[] =>
  rows.toSorted(
    (a, b) =>
      PARTS.indexOf(a.segment) - PARTS.indexOf(b.segment) ||
      (a.segment === 'in_progress' ? latest(a.updatedAt, b.updatedAt) : soonest(a.dueAt, b.dueAt)),
  )

/** What is new first, the newest at the top; the rest as in one workspace. */
export const joinReady = <T extends ReadyRow>(rows: readonly T[]): T[] =>
  rows.toSorted(
    (a, b) =>
      latest(a.newSince, b.newSince) ||
      soonest(a.scheduledOn, b.scheduledOn) ||
      soonest(a.dueAt, b.dueAt),
  )
