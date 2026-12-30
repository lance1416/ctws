import type { TodayTaskResponse } from '@ctws/contracts'
import { useIsFetching, useIsMutating, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { ymd } from '../../../platform/time/dates'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { movementQuery, taskKeys } from '../api'

/** All tasks, only the late ones. */
export const LATE_TASKS = '/tasks?due=late'

/** How many tasks are late, planned again or not: the number Tasks has. Undefined till it is read. */
export function useLateCount(): number | undefined {
  const projects = useQuery(movementQuery(useAccountToday())).data
  return projects?.reduce((n, p) => n + p.overdue, 0)
}

/** How many late tasks Today does not list, being planned for a later day. Null till it is known. */
export function useLatePlannedLater(
  listed: readonly TodayTaskResponse[] | undefined,
): number | null {
  const timeZone = useTimeZone()
  const today = useAccountToday()
  const all = useLateCount()
  // A row leaves at once and the count comes after it: in between the last answer stands.
  const moving = useIsMutating() + useIsFetching({ queryKey: taskKeys.all }) > 0
  const [kept, setKept] = useState<number | null>(null)
  if (moving || all === undefined || !listed) return kept
  const here = listed.filter((t) => t.dueAt && ymd(new Date(t.dueAt), timeZone) < today).length
  const later = Math.max(0, all - here)
  if (later !== kept) setKept(later)
  return later
}
