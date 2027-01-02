import {
  projectId,
  userId,
  type AllTasksResponse,
  type ProjectId,
  type TaskId,
  type TaskResponse,
  type UserId,
} from '@ctws/contracts'
import { addDays } from '@ctws/core/day'
import { ymd } from '../../../platform/time/dates'
import { isFinished } from './status'
import { flatten } from './tree/flatten'

/** The statuses an open task can have, in the order the page offers them. */
export const OPEN_STATUSES = ['in_progress', 'todo', 'backlog'] as const
type OpenStatus = (typeof OPEN_STATUSES)[number]

const TASK_SORTS = [
  { id: 'project', label: 'Project' },
  { id: 'due', label: 'Due' },
  { id: 'reminder', label: 'Reminder' },
] as const
type TaskSort = (typeof TASK_SORTS)[number]['id']

/** The orders to choose from: by reminder only among what has one. */
export const sortsOf = (l: Listed) => TASK_SORTS.filter((s) => s.id !== 'reminder' || l.reminder)

/** "Due in 14 days": today, and as many after it. */
const SOON_DAYS = 14

const DUE = ['late', 'soon', 'none'] as const

/** What the page with all tasks is narrowed to and ordered by, as the address keeps it. */
export type Listed = {
  due: (typeof DUE)[number] | null
  waiting: boolean
  reminder: boolean
  status: OpenStatus | null
  project: ProjectId | null
  /** Of a team: the reader's own, one member's, or nobody's. */
  person: 'me' | 'none' | UserId | null
  /** As picked; null is the order the filters give it. */
  picked: TaskSort | null
}

export function listedOf(params: URLSearchParams): Listed {
  const person = params.get('person')
  return {
    due: DUE.find((d) => d === params.get('due')) ?? null,
    waiting: params.has('waiting'),
    reminder: params.has('reminder'),
    status: OPEN_STATUSES.find((s) => s === params.get('status')) ?? null,
    project: projectId.safeParse(params.get('project')).data ?? null,
    person: person === 'me' || person === 'none' ? person : (userId.safeParse(person).data ?? null),
    picked: TASK_SORTS.find((s) => s.id === params.get('sort'))?.id ?? null,
  }
}

/** Whether it is narrowed by more than a project, whose tasks stay a tree. */
const isByTask = (l: Listed, text: string) =>
  l.due !== null || l.waiting || l.reminder || l.status !== null || l.person !== null || text !== ''

export const isFiltered = (l: Listed) => isByTask(l, '') || l.project !== null

/**
 * The order in force: the one picked, else by the day of the reminder among what has one, by due day
 * among other tasks picked out of their trees.
 */
export const sortOf = (l: Listed, text: string): TaskSort =>
  sortsOf(l).find((s) => s.id === l.picked)?.id ??
  (l.reminder ? 'reminder' : isByTask(l, text) ? 'due' : 'project')

/** Whether whole trees are shown, a project's after another's. */
export const isTrees = (l: Listed, text: string) =>
  !isByTask(l, text) && sortOf(l, text) === 'project'

/** An open task, with what its row says beside it. */
export type OpenTask = {
  task: TaskResponse
  /** The task it is part of. */
  under: string | null
  isParent: boolean
  /** The day of its deadline, in the account's zone. */
  dueOn: string | null
}

/** Every open task, the projects in the order given and each project's in its tree's. */
export function openTasksIn(
  all: Pick<AllTasksResponse, 'tasks'>,
  projects: readonly ProjectId[],
  timeZone: string,
): OpenTask[] {
  const byId = new Map(all.tasks.map((t) => [t.id, t]))
  const parents = new Set(all.tasks.map((t) => t.parentId))
  return projects.flatMap((project) =>
    flatten(
      all.tasks.filter((t) => t.projectId === project),
      new Set<TaskId>(),
    ).flatMap(({ id }) => {
      const task = byId.get(id)!
      if (isFinished(task.status)) return []
      const under = task.parentId === null ? undefined : byId.get(task.parentId)
      return {
        task,
        under: under?.title ?? null,
        isParent: parents.has(id),
        dueOn: task.dueAt === null ? null : ymd(new Date(task.dueAt), timeZone),
      }
    }),
  )
}

type Facts = Pick<AllTasksResponse, 'blockers' | 'reminders'>

const isLate = (t: OpenTask, today: string) => t.dueOn !== null && t.dueOn < today
const isSoon = (t: OpenTask, today: string) =>
  t.dueOn !== null && t.dueOn >= today && t.dueOn <= addDays(today, SOON_DAYS)
// A task with subtasks is planned by them: without a date are only the others.
const isUndated = (t: OpenTask) => !t.isParent && t.dueOn === null && t.task.scheduledOn === null
const isWaiting = (t: OpenTask, { blockers }: Facts) => (blockers[t.task.id]?.length ?? 0) > 0
/** A task with subtasks is not counted: each of those is whose it is. */
const isOf = (t: OpenTask, person: UserId | null) =>
  !t.isParent && (t.task.assignee?.id ?? null) === person
const isReminded = (t: OpenTask, { reminders }: Facts) => reminders[t.task.id] !== undefined

/** What each filter would leave of all of them. */
export function filterCounts(open: readonly OpenTask[], facts: Facts, today: string) {
  const count = (is: (t: OpenTask) => boolean) => open.filter(is).length
  return {
    late: count((t) => isLate(t, today)),
    soon: count((t) => isSoon(t, today)),
    none: count(isUndated),
    waiting: count((t) => isWaiting(t, facts)),
    reminder: count((t) => isReminded(t, facts)),
    /** A task with subtasks has their status, so it is not one more. */
    person: (id: UserId | null) => count((t) => isOf(t, id)),
    status: (s: OpenStatus) => count((t) => !t.isParent && t.task.status === s),
  }
}

/**
 * The tasks a search and the filters leave, in order. Without either, by due day, a task with
 * subtasks is there only for a deadline of its own.
 */
export function narrowed(
  open: readonly OpenTask[],
  facts: Facts,
  l: Listed,
  text: string,
  today: string,
  /** The reader, for what is theirs; null until the account is read. */
  me: UserId | null = null,
): OpenTask[] {
  const isTheirs = (t: OpenTask) =>
    l.person === 'none'
      ? isOf(t, null)
      : l.person === 'me'
        ? me !== null && isOf(t, me)
        : isOf(t, l.person)
  const words = text.toLocaleLowerCase()
  const left = open.filter(
    (t) =>
      (l.project === null || t.task.projectId === l.project) &&
      (l.due === null ||
        (l.due === 'late'
          ? isLate(t, today)
          : l.due === 'soon'
            ? isSoon(t, today)
            : isUndated(t))) &&
      (!l.waiting || isWaiting(t, facts)) &&
      (!l.reminder || isReminded(t, facts)) &&
      (l.status === null || (!t.isParent && t.task.status === l.status)) &&
      (l.person === null || isTheirs(t)) &&
      t.task.title.toLocaleLowerCase().includes(words) &&
      (isByTask(l, text) || !t.isParent || t.dueOn !== null),
  )
  const sort = sortOf(l, text)
  if (sort === 'project') return left
  const dayOf = (t: OpenTask) =>
    (sort === 'reminder' ? facts.reminders[t.task.id] : t.dueOn) ?? '9999'
  // The sort keeps the projects' order among those of the same day, and among those with none.
  return left.toSorted((a, b) => dayOf(a).localeCompare(dayOf(b)))
}
