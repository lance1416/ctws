import type { TaskStatus } from '@ctws/contracts'
import { addDays } from '@ctws/core/day'
import { nearDay, shortDay, weekdayOf, ymd } from '../../../../platform/time/dates'
import { type DueTone, dueTone } from '../../../../platform/time/dueTone'
import { isFinished } from '../status'

/** The tree's Due column: what it says, and how loudly. */
export type TreeDue = { text: string; tone: DueTone }

/**
 * A task's deadline: by its nearest name within the week ("Today", "Tomorrow", "Fri"), else its
 * date, as is one missed or on a settled task. `today` is given; nothing here reads the clock.
 */
export function treeDue(
  task: { dueAt: string | null; status: TaskStatus },
  today: string,
  timeZone: string,
): TreeDue | null {
  const settled = isFinished(task.status)
  if (!task.dueAt) return null
  const day = ymd(new Date(task.dueAt), timeZone)
  const tone = dueTone(day, today, settled)
  if (settled || day < today) return { text: shortDay(day, today), tone }
  const near = nearDay(day, today)
  return {
    text: near ?? (day <= addDays(today, 6) ? weekdayOf(day, true) : shortDay(day, today)),
    tone,
  }
}
