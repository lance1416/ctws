import {
  type ObjectType,
  api,
  type DeletedResponse,
  type ProjectId,
  type ResponseOf,
  type TaskId,
  type TaskPosition,
  type TaskResponse,
  type UpdateTaskBody,
} from '@ctws/contracts'
import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { call, type CallOptions } from '../../platform/http/api'
import { ifStill } from '../../platform/http/ifStill'
import { space } from '../../platform/http/space'
import type { CreateTaskForm } from './logic/taskForm'
import { takesOff, type Written } from './logic/ownWrites'

type Range = { from: string; to: string }

/**
 * This module's query keys. Every one starts with `'tasks'`, so `all` reaches each of them and
 * nothing else.
 *
 * Today's, Done's and Movement's answers are the server's for one day, so that day (the account's,
 * from `useAccountToday`) is in their keys: a page left open past midnight asks again. It is not
 * sent; the server knows the account's day.
 */
export const taskKeys = {
  all: ['tasks'] as const,
  /** Every project's list, for optimistic edits across all of them. */
  lists: ['tasks', 'list'] as const,
  /** Every project's open tasks at once: among the lists, so what a row changes shows here too. */
  everywhere: ['tasks', 'list', 'everywhere'] as const,
  list: (projectId: ProjectId) => [...taskKeys.lists, projectId] as const,
  one: (id: TaskId) => ['tasks', 'one', id] as const,
  /** Today's list, whichever day it was read for. */
  todays: ['tasks', 'today'] as const,
  today: (day: string) => [...taskKeys.todays, day] as const,
  movement: (day: string) => ['tasks', 'movement', day] as const,
  ready: (day: string) => ['tasks', 'ready', day] as const,
  calendar: (range: Range) => ['tasks', 'calendar', range.from, range.to] as const,
  reviewWeeks: (today: string) => ['tasks', 'review-weeks', today] as const,
  review: (range: Range) => ['tasks', 'review', range.from, range.to] as const,
  day: (day: string) => ['tasks', 'day', day] as const,
  /** What a day had planned and not touched, whichever day. */
  untouchedPlans: ['tasks', 'untouched-plan'] as const,
  untouchedPlan: (day: string) => [...taskKeys.untouchedPlans, day] as const,
  pushed: (range: Range) => ['tasks', 'pushed', range.from, range.to] as const,
  /** The untouched tasks, the first ten or all. */
  untouched: ['tasks', 'untouched'] as const,
  dependencies: (id: TaskId) => ['tasks', 'dependencies', id] as const,
}

/** What a write from the pane waits to see refetched: any edit can move a task between lists. */
export const WRITE_AWAITS = [taskKeys.all]

/** The list and its rollups share one cache entry, so the numbers always match the rows. */
export type ProjectTasks = ResponseOf<typeof api.tasks.board>

export const projectTasksQuery = (projectId: ProjectId) =>
  queryOptions({
    queryKey: taskKeys.list(projectId),
    queryFn: ({ signal }) => call(api.tasks.board, { query: { projectId } }, { signal }),
  })

/** Every open task of every live project, for the page with all tasks. */
export const allTasksQuery = () =>
  queryOptions({
    queryKey: taskKeys.everywhere,
    queryFn: ({ signal }) => call(api.tasks.all, { query: { view: 'all' } }, { signal }),
  })

/** One task by its id: what a link to a task asks to find the project it lives in. */
export const taskQuery = (id: TaskId) =>
  queryOptions({
    queryKey: taskKeys.one(id),
    queryFn: ({ signal }) => call(api.tasks.get, { params: { id } }, { signal }),
  })

/** Whether a task that has left its list was deleted (404), or is only elsewhere: asked each time. */
export const stillThereQuery = (id: TaskId) =>
  queryOptions({
    queryKey: [...taskKeys.one(id), 'there'],
    queryFn: ({ signal }) => call(api.tasks.get, { params: { id } }, { signal }),
    gcTime: 0,
  })

/**
 * The scope of the writes that move rows at once, before the server answers: they go out one at a
 * time, so two quick moves land in the order they were made.
 */
export const ROW_WRITES = { id: 'tasks:rows' }

// The server owns the segments and their order; nothing here re-derives either.
export const todayQuery = (day: string) =>
  queryOptions({
    queryKey: taskKeys.today(day),
    queryFn: async ({ signal }) =>
      (await call(api.tasks.today, { query: { view: 'today' } }, { signal })).tasks,
  })

/**
 * Per project: what is late, what is next, when it last moved. Archived projects are not in it.
 * Every number is the server's, computed in the user's timezone; nothing is re-derived here.
 */
export const movementQuery = (day: string) =>
  queryOptions({
    queryKey: taskKeys.movement(day),
    queryFn: async ({ signal }) =>
      (await call(api.tasks.movement, { query: { view: 'movement' } }, { signal })).projects,
  })

/** Leaves that could be started now, in the server's order. */
/** A task's own recorded changes, newest first: what a finished one comes back to. */
export async function taskChanges(id: TaskId): Promise<{ type: string; payload: unknown }[]> {
  const { entries } = await call(api.timeline.of, {
    query: { type: 'task', id, kinds: 'change' },
  })
  return entries.flatMap((e) => (e.kind === 'change' ? [e.event] : []))
}

export const readyQuery = (day: string) =>
  queryOptions({
    queryKey: taskKeys.ready(day),
    queryFn: async ({ signal }) =>
      (await call(api.tasks.ready, { query: { view: 'ready' } }, { signal })).tasks,
  })

// The server owns the matching and the order; nothing here re-ranks or re-filters.
export const taskCalendarQuery = (range: Range) =>
  queryOptions({
    queryKey: taskKeys.calendar(range),
    queryFn: async ({ signal }) =>
      (await call(api.tasks.calendar, { query: { view: 'calendar', ...range } }, { signal }))
        .entries,
  })

/** What happened in a week under review, read from the change log; the server says its bounds. */
export const reviewQuery = (range: Range) =>
  queryOptions({
    queryKey: taskKeys.review(range),
    queryFn: ({ signal }) =>
      call(api.tasks.review, { query: { view: 'review', ...range } }, { signal }),
  })

/** One day read from the change log: finished, moved and dropped, each task once. */
export const dayTasksQuery = (day: string) =>
  queryOptions({
    queryKey: taskKeys.day(day),
    queryFn: ({ signal }) => call(api.tasks.day, { query: { view: 'day', day } }, { signal }),
  })

/** What was planned for a day and had nothing done to it, each task as it is now. */
export const untouchedPlanQuery = (day: string) =>
  queryOptions({
    queryKey: taskKeys.untouchedPlan(day),
    queryFn: async ({ signal }) =>
      (await call(api.tasks.untouchedPlan, { query: { view: 'untouched-plan', day } }, { signal }))
        .tasks,
  })

/** The deadlines pushed later in a week. */
export const pushedQuery = (range: Range) =>
  queryOptions({
    queryKey: taskKeys.pushed(range),
    queryFn: async ({ signal }) =>
      (await call(api.tasks.pushed, { query: { view: 'pushed', ...range } }, { signal })).tasks,
  })

export type UntouchedTasks = ResponseOf<typeof api.tasks.untouched>

/** The backlog untouched for eight weeks: the first ten and how many, or every one. */
export const untouchedQuery = (all: boolean) =>
  queryOptions({
    queryKey: [...taskKeys.untouched, all],
    queryFn: ({ signal }) =>
      call(
        api.tasks.untouched,
        { query: { view: 'untouched', ...(all ? { all: 'true' as const } : {}) } },
        { signal },
      ),
    // The ten stay while the rest come.
    placeholderData: keepPreviousData,
  })

/** The reader has opened what another member gave them. */
export const sawTask = (id: TaskId): Promise<void> => call(api.tasks.seen, { params: { id } })

/** Leaves an untouched task out of that list for another eight weeks. */
export const keepTask = (id: TaskId): Promise<void> => call(api.tasks.keep, { params: { id } })

/** The review's weeks with how many each finished; read again on a new day, when one begins. */
export const reviewWeeksQuery = (today: string) =>
  queryOptions({
    queryKey: taskKeys.reviewWeeks(today),
    queryFn: async ({ signal }) =>
      (await call(api.tasks.reviewWeeks, { query: { view: 'review-weeks' } }, { signal })).weeks,
  })

/** Both directions for one task, finished blockers included -- what the detail pane shows. */
export const dependenciesQuery = (id: TaskId) =>
  queryOptions({
    queryKey: taskKeys.dependencies(id),
    queryFn: ({ signal }) => call(api.tasks.dependencies, { params: { id } }, { signal }),
  })

/** `id` is the task that waits; `blockerId` is what it waits for. */
export function addDependency(id: TaskId, blockerId: TaskId): Promise<void> {
  return takesOff(id, ['blockers'], call(api.tasks.addDependency, { params: { id, blockerId } }))
}

export function removeDependency(id: TaskId, blockerId: TaskId): Promise<void> {
  return takesOff(id, ['blockers'], call(api.tasks.removeDependency, { params: { id, blockerId } }))
}

/** Without a `status` the server files the task under `todo`. */
export function createTask(body: CreateTaskForm): Promise<TaskResponse> {
  const made = call(api.tasks.create, { body })
  return body.parentId ? takesOff(body.parentId, ['children'], made) : made
}

/** Relates a new task to the thing it was made from: a person, an organisation, a meeting. */
export function relateTask(id: TaskId, to: { type: ObjectType; id: string }): Promise<unknown> {
  const note = to.type === 'meeting' ? 'Made in this meeting' : null
  return call(api.relations.create, { body: { from: { type: 'task', id }, to, note } })
}

export function patchTask(
  id: TaskId,
  body: UpdateTaskBody,
  how?: CallOptions,
): Promise<TaskResponse> {
  const write = takesOff(
    id,
    Object.keys(body) as Written[],
    call(api.tasks.update, { params: { id }, body }, how),
  )
  return body.parentId ? takesOff(body.parentId, ['children'], write) : write
}

/** Where a move left a task, as its Undo says it: the place among others is not of it. */
export type Left = Pick<TaskResponse, 'projectId' | 'parentId' | 'stageId'>

/**
 * A move is a PATCH that names where the task lands; the server keeps the tree whole. `left` is for
 * the Undo of one.
 */
export function moveTask(id: TaskId, position: TaskPosition, left?: Left): Promise<TaskResponse> {
  return patchTask(id, { ...position, ...(left && ifStill(left)) })
}

/** A repeating one with `keep` is skipped and its series goes on; `stop` makes it the last. */
export function deleteTask(id: TaskId, series: 'keep' | 'stop' = 'stop'): Promise<DeletedResponse> {
  return takesOff(id, ['deleted'], call(api.tasks.remove, { params: { id }, query: { series } }))
}

/** The Undo of making one: in a team, only while nobody else has done anything to it. */
export const unmakeTask = (id: TaskId): Promise<DeletedResponse> =>
  takesOff(
    id,
    ['deleted'],
    call(api.tasks.remove, {
      params: { id },
      query: { series: 'stop', ...(space.team ? { untouched: 'true' as const } : {}) },
    }),
  )
