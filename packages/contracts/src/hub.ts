import { z } from 'zod'
import { calendarEntry, WINDOW_REFUSED, windowIsBounded } from './calendar'
import { calendarDate, instant } from './common'
import { projectId, taskId, workspaceId } from './id'
import { reminderResponse } from './reminder'
import { dayTaskMove, readyTaskResponse, todayTaskResponse } from './task'

/**
 * A person's own day, out of the private workspace and each team: what these answer is joined from
 * reads of one workspace each, and every row says which one it is of. Of a team only what is the
 * person's: tasks with their name, meetings they take part in, reminders they set.
 */
const ofOne = { workspaceId }

/** Days in the account's zone, both included. */
export const hubWindowQuery = z
  .object({ from: calendarDate, to: calendarDate })
  .strict()
  .refine(windowIsBounded, { message: WINDOW_REFUSED, path: ['to'] })

export const hubTodayResponse = z.object({ tasks: z.array(todayTaskResponse.extend(ofOne)) })

/** Those that are new to the person first. */
export const hubReadyResponse = z.object({ tasks: z.array(readyTaskResponse.extend(ofOne)) })

const hubEntry = calendarEntry.extend(ofOne)
export const hubCalendarResponse = z.object({
  tasks: z.array(hubEntry),
  meetings: z.array(hubEntry),
})

/** Every one there is, days gone by and still to come, in the order of their days. */
export const hubRemindersResponse = z.object({
  reminders: z.array(reminderResponse.extend(ofOne)),
})

const teamWork = z.object({
  id: taskId,
  title: z.string(),
  projectId,
  projectName: z.string(),
  /** What it is under. */
  parent: z.object({ id: taskId, title: z.string() }).nullable(),
  /** When the person did it, and the day of that in the account's zone. */
  at: instant,
  day: calendarDate,
})

/**
 * What the person did in a window to the tasks of their teams, whoever those are of. By how the
 * window left each task, as the review and the wrap-up tell the private ones, which are not here.
 */
const myWork = z.object({
  finished: z.array(
    teamWork.extend({
      /** What it is under closed in the window too: a heading over what closed it. */
      parentClosed: z.boolean(),
    }),
  ),
  /** Once a task, by its latest start, whatever came of it. */
  started: z.array(teamWork),
  dropped: z.array(teamWork),
  /** Changed status or stage, and still open when the window ended. */
  moved: z.array(teamWork.extend(dayTaskMove)),
})
export type MyWork = z.infer<typeof myWork>
export const hubFinishedResponse = z.object({
  finished: z.array(myWork.shape.finished.element.extend(ofOne)),
  started: z.array(myWork.shape.started.element.extend(ofOne)),
  dropped: z.array(myWork.shape.dropped.element.extend(ofOne)),
  moved: z.array(myWork.shape.moved.element.extend(ofOne)),
})

/**
 * How many leaves the person finished each week, by its Monday: a row for each workspace and week.
 * Those of each workspace run without a gap to this week, the private ones from where the review's
 * own list starts, a team's from the first week with one.
 */
export const hubWeeksResponse = z.object({
  weeks: z.array(z.object({ ...ofOne, from: calendarDate, finished: z.number().int() })),
})
