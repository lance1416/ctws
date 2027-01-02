import type { CalendarEntry, ReadyTaskResponse, TodayTaskResponse } from '@ctws/contracts'
import type { Queryable } from '../../platform/db/client'
import type { Mine } from '../../shell/hub'
import { signersOf, whoAre } from '../../shell/members'
import { type ReaderAndNames, toCalendarEntry, toReadyResponse, toTodayResponse } from './mapper'
import {
  blockersFor,
  listReady,
  listTaskCalendar,
  listToday,
  type OfPerson,
  type ReadyTask,
} from './queries'
import type { Task } from './tables'

/*
 * The lists of tasks that the page of one workspace shows and that a person's own hub joins from
 * all of theirs: each reads one workspace.
 */

/** Who reads these tasks, and the people they name: a second read, and none where there are none. */
export const readerOfTasks = async (
  q: Queryable,
  at: Mine,
  rows: readonly Task[],
): Promise<ReaderAndNames> => ({
  by: at.by,
  who: await whoAre(q, [...rows.map((t) => t.assigneeId), ...signersOf(at, rows)]),
})

export async function todayTasks(
  q: Queryable,
  at: Mine,
  person: OfPerson,
): Promise<TodayTaskResponse[]> {
  const rows = await listToday(q, at.workspaceId, at.zone, at.now, person)
  const seen = await readerOfTasks(q, at, rows)
  const ids = rows.map((t) => t.id)
  const blockers = await blockersFor(q, at.workspaceId, ids)
  return rows.map((t) => toTodayResponse(t, blockers, seen))
}

export async function readyTasks(
  q: Queryable,
  at: Mine,
  person: OfPerson,
  isForHub = false,
): Promise<(ReadyTaskResponse & Pick<ReadyTask, 'children'>)[]> {
  const rows = await listReady(q, at.workspaceId, at.zone, at.now, person, isForHub)
  const seen = await readerOfTasks(q, at, rows)
  return rows.map((t) => ({ ...toReadyResponse(t, seen), children: t.children }))
}

export async function calendarTasks(
  q: Queryable,
  at: Mine,
  range: { from: string; to: string },
  person?: OfPerson,
): Promise<CalendarEntry[]> {
  const rows = await listTaskCalendar(q, at.workspaceId, at.zone, range, at.now, person)
  const names = rows.map((t) => t.assigneeId)
  const who = await whoAre(q, names)
  return rows.map((t) => toCalendarEntry(t, { who }))
}
