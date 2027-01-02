import { z } from 'zod'
import { workspaceId } from './id'
import { readyTaskResponse, todayTaskResponse } from './task'

/**
 * A person's own day, out of the private workspace and each team: what these answer is joined from
 * reads of one workspace each, and every row says which one it is of. Of a team only what is the
 * person's: tasks with their name, meetings they take part in, reminders they set.
 */
const ofOne = { workspaceId }

export const hubTodayResponse = z.object({ tasks: z.array(todayTaskResponse.extend(ofOne)) })

/** Those that are new to the person first. */
export const hubReadyResponse = z.object({ tasks: z.array(readyTaskResponse.extend(ofOne)) })
