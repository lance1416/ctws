import { z } from 'zod'
import {
  communicationId,
  meetingId,
  objectId,
  projectId,
  type ProjectId,
  stageId,
  taskId,
  type TaskId,
  userId,
} from './id'
import { WINDOW_REFUSED, windowIsBounded } from './calendar'
import {
  askedDay,
  calendarDate,
  documentText,
  instant,
  ifStillOf,
  patchOf,
  replacedOf,
  titleText,
  viewQuery,
  writtenFrom,
} from './common'
import { CHANNELS } from './channel'
import { repeat } from './repeat'
import { pageInfo } from './page'
import { stageResponse } from './project'
import { signedBy, whoResponse } from './team'

export const TASK_STATUSES = ['backlog', 'todo', 'in_progress', 'done', 'cancelled'] as const
const taskStatus = z.enum(TASK_STATUSES)
export type TaskStatus = z.infer<typeof taskStatus>

/** The statuses that close a task: off Today, the calendar and every open count. */
export const FINISHED_TASK_STATUSES = ['done', 'cancelled'] as const satisfies readonly TaskStatus[]

/** Left out of progress, with everything under them: not started on purpose, or not happening. */
export const UNCOUNTED_TASK_STATUSES = [
  'backlog',
  'cancelled',
] as const satisfies readonly TaskStatus[]

/**
 * The count tasks adds to each project in the list: its tasks neither finished, cancelled nor
 * deleted.
 */
export const OPEN_TASKS_COLUMN = 'openTasks'

/** The count tasks adds beside it: its live tasks with a live task under them, for Move to…'s "›". */
export const PARENT_TASKS_COLUMN = 'parentTasks'

/** The transitions a review recounts, by the list each goes in. */
export const REVIEW_TRANSITIONS = {
  finished: 'done',
  started: 'in_progress',
  dropped: 'cancelled',
} as const satisfies Record<string, TaskStatus>
export type ReviewList = keyof typeof REVIEW_TRANSITIONS

/**
 * A new task's status. `todo`, not `backlog`: the rollup skips a backlog node before its children,
 * so a backlog default would leave a parent at no progress with every child done.
 */
export const NEW_TASK_STATUS = 'todo' satisfies TaskStatus

/** The deepest a task may sit; a root is at depth 1. */
export const MAX_TASK_DEPTH = 10

const title = titleText
const notes = documentText

export const taskParams = z.object({ id: taskId }).strict()

/** Deleting one of a repeating task's: skip it and keep the series going, or end it there. */
export const deleteTaskQuery = z
  .object({
    series: z.enum(['keep', 'stop']).default('stop'),
    /** Only while nobody else has changed it or put a task under it: the Undo of making it. */
    untouched: z.literal('true').optional(),
  })
  .strict()

// The server computes rank; neither create nor update accepts one.
export const createTaskBody = z
  .object({
    /** Named by the page: a create sent again with it makes no other. */
    id: taskId.optional(),
    projectId: projectId,
    parentId: taskId.nullish(),
    title,
    notes: notes.nullish(),
    status: taskStatus.default(NEW_TASK_STATUS),
    scheduledOn: calendarDate.nullish(),
    dueAt: instant.nullish(),
    /** One of the project's stages. */
    stageId: stageId.nullish(),
    /** Only a leaf with a planned day or a deadline repeats. */
    repeat: repeat.nullish(),
    /** A member of the team; refused in a private workspace, whose tasks have no person. */
    assigneeId: userId.nullish(),
  })
  .strict()

/**
 * Where a task lands: the project and parent it goes under, and at most one neighbour it goes
 * next to (at the end without one). The server computes the rank.
 */
const taskPosition = {
  projectId,
  parentId: taskId.nullable(),
  beforeId: taskId,
  afterId: taskId,
}
const POSITION_KEYS = Object.keys(taskPosition)

/** A task's own fields, as an update writes them: null clears one. */
const taskValues = {
  title,
  status: taskStatus,
  scheduledOn: calendarDate.nullable(),
  dueAt: instant.nullable(),
  stageId: stageId.nullable(),
  /** Null stops it repeating; this one stays as it is. */
  repeat: repeat.nullable(),
  /** As when it is made; null leaves it without a person. */
  assigneeId: userId.nullable(),
}
const taskFields = { ...taskValues, notes: notes.nullable() }

/**
 * A task's own fields, and its position. A position is checked as a whole: the tree stays
 * acyclic, within depth, and on one project. No rank: the server computes it.
 */
export const updateTaskBody = patchOf({
  /** Of a move: the project, the parent and the stage, not the place among others. */
  ifStill: ifStillOf({
    // First, as a move to another project takes the stage away too.
    projectId: taskPosition.projectId,
    parentId: taskPosition.parentId,
    ...taskValues,
  }),
  ...taskFields,
  ...taskPosition,
  /**
   * With it, only what `notes` changed is changed: what others wrote since stays, as in a note.
   * Each text is told against `notes` as sent, null as ''. Notes left blank are stored as null.
   */
  from: writtenFrom,
}).refine(
  (b) =>
    !POSITION_KEYS.some((k) => k in b) || (b.projectId !== undefined && b.parentId !== undefined),
  {
    message: 'a move names both the projectId and the parentId it lands under',
    path: ['parentId'],
  },
)

export const taskResponse = z.object({
  id: taskId,
  projectId: projectId,
  parentId: taskId.nullable(),
  title: z.string(),
  notes: z.string().nullable(),
  status: taskStatus,
  scheduledOn: calendarDate.nullable(),
  dueAt: instant.nullable(),
  rank: z.string(),
  stageId: stageId.nullable(),
  /** When it reached its stage, for "5d" on the board by stage. */
  stageSince: instant.nullable(),
  completedAt: instant.nullable(),
  repeat: repeat.nullable(),
  /** The one made when this one was done or cancelled. */
  nextId: taskId.nullable(),
  /** In a team, the member whose task it is; null in a private workspace. */
  assignee: whoResponse.nullable(),
  /** Another member gave it to the reader, who has not opened, planned or started it yet. */
  isNewToMe: z.boolean(),
  ...signedBy,
  createdAt: instant,
  updatedAt: instant,
})

/** The leaf that got its first subtask, as it was: it holds neither of its own from then on. */
const parentBefore = { parent: taskResponse.pick({ id: true, status: true, scheduledOn: true }) }

export const madeTaskResponse = taskResponse.extend(replacedOf(parentBefore))
export type MadeTaskResponse = z.infer<typeof madeTaskResponse>

const { title: titleWas, status, scheduledOn, dueAt, stageId: stageWas } = taskResponse.shape
export const changedTaskResponse = taskResponse.extend({
  ...replacedOf({
    title: titleWas,
    status,
    scheduledOn,
    dueAt,
    stageId: stageWas,
    repeat: taskResponse.shape.repeat,
    assigneeId: userId.nullable(),
    /** Of a move: where it was, and the one it stood before; null for the last. */
    projectId,
    parentId: taskId.nullable(),
    beforeId: taskId.nullable(),
    /** The stages that it and those under it had, which another project does not keep. */
    stages: z.array(z.object({ id: taskId, stageId })),
    ...parentBefore,
  }),
  /**
   * In a team, of a repeating task opened again whose next one stays because of somebody else: their
   * name, where it is known.
   */
  nextKept: z.object({ by: z.string().nullable() }).optional(),
})
export type ChangedTaskResponse = z.infer<typeof changedTaskResponse>

/**
 * Why a PATCH to a parent's status or planned day is refused: a task with subtasks takes its
 * status from them and is planned by them. The parent's deadline is its own.
 */
export const DERIVED_STATUS_REFUSED = 'a task with subtasks takes its status from them'
export const DERIVED_PLAN_REFUSED = 'a task with subtasks is planned by its subtasks'

/** One step of the path from a task's project down to its parent: the tree it sits in. */
const pathStep = z.object({ id: taskId, title: z.string() })

/** Derived from a task's whole subtree, so it travels beside the task, never on it. */
const rollupResponse = z.object({
  /** 0..1, or null for a task the rollup leaves out (backlog, cancelled). */
  progress: z.number().min(0).max(1).nullable(),
  /** Across the subtree, this task included. */
  inProgress: z.number().int().min(0),
  overdue: z.number().int().min(0),
})
export type RollupResponse = z.infer<typeof rollupResponse>

/**
 * A parent's leaves, counted for its progress square and its "1/4": how
 * many are done, how many count (neither in the backlog nor cancelled), and how many wait in the
 * backlog.
 */
export const childCounts = z.object({
  done: z.number().int().min(0),
  counted: z.number().int().min(0),
  backlog: z.number().int().min(0),
})
export type ChildCounts = z.infer<typeof childCounts>

/** Another task at the end of a dependency, named with its project because one may cross. */
const dependencyRef = z.object({
  id: taskId,
  title: z.string(),
  projectId: projectId,
  projectName: z.string(),
  done: z.boolean(),
})
export type DependencyRef = z.infer<typeof dependencyRef>

export const dependencyLists = z.object({
  blockedBy: z.array(dependencyRef),
  blocks: z.array(dependencyRef),
})

export const dependencyParams = z.object({ id: taskId, blockerId: taskId }).strict()

/** Only the tasks of the reader, of nobody, or of one member. */
const person = z.union([z.enum(['me', 'none']), userId]).optional()
export type TaskPerson = z.infer<typeof person>

/** With `person`, also the tasks above one of his, so that each tree holds together. */
export const projectTasksQuery = z.object({ projectId: projectId, person }).strict()

/**
 * With `person`, the numbers of each project and the total are of his tasks only, and the tasks
 * above one of his are there too. What is counted under a task is counted whoever it is of.
 */
export const allTasksQuery = viewQuery('all', { person })
export const todayQuery = viewQuery('today', { person })
export const readyQuery = viewQuery('ready', { person })

/**
 * What comes next about a thing, for a card on the board by stage: its next meeting not
 * yet over, and the soonest day a reply to it is awaited by.
 */
const nextAbout = z.object({
  meeting: z.object({ id: meetingId, title: z.string(), startsAt: instant }).optional(),
  followUp: z
    .object({
      id: communicationId,
      on: calendarDate,
      turn: z.enum(['them', 'me']),
      channel: z.enum(CHANNELS),
    })
    .optional(),
})
export type NextAbout = z.infer<typeof nextAbout>

/** A project's flat task list with each task's rollup and what is still in its way. */
export const projectTasksResponse = z.object({
  /** The project's stages, in order, for the board by stage. */
  stages: z.array(stageResponse),
  tasks: z.array(taskResponse),
  rollups: z.record(taskId, rollupResponse),
  /** Keyed by the waiting task; unfinished blockers only. */
  blockers: z.record(taskId, z.array(dependencyRef)),
  /**
   * The organisations each task is linked to, for the mark after its name in the tree; a
   * task linked to none is not a key.
   */
  organisations: z.record(taskId, z.array(z.object({ id: z.string(), title: z.string() }))),
  /**
   * What comes next about the nodes with a stage, their ancestors and their organisations, keyed
   * by their ids; a card reads the soonest among its own. Things with nothing next are not
   * keys.
   */
  next: z.record(objectId, nextAbout),
  /** Each task's first GitHub pull request, as "#418", for its card; none, no key. */
  pullRequests: z.record(taskId, z.string()),
})

/**
 * Every open task of the projects not archived, the Inbox among them: the page with all tasks,
 * which searches and filters them itself.
 */
export const allTasksResponse = z.object({
  projects: z.array(
    z.object({
      projectId: projectId,
      stages: z.array(stageResponse),
      /** Its tasks with no subtask that are done, and cancelled. */
      done: z.number().int().nonnegative(),
      cancelled: z.number().int().nonnegative(),
    }),
  ),
  /** The open tasks, and any closed task above an open one, so that each tree holds together. */
  tasks: z.array(taskResponse),
  children: z.record(taskId, childCounts),
  blockers: projectTasksResponse.shape.blockers,
  organisations: projectTasksResponse.shape.organisations,
  /** Open tasks with no subtask, as the list of projects counts them. */
  total: z.number().int().nonnegative(),
  /** The day of each task's reminder that is not dismissed; none, no key. */
  reminders: z.record(taskId, calendarDate),
})
export type AllTasksResponse = z.infer<typeof allTasksResponse>

/** What changed state in a window, read from the event log and grouped by project. */
const reviewTask = z.object({
  id: taskId,
  title: z.string(),
  at: instant,
  /** What it is under, so the leaves of one parent are told as one line. */
  parent: z.object({ id: taskId, title: z.string() }).nullable(),
})

/** A task was given a stage. */
export const stageMove = z.object({
  taskId,
  title: z.string(),
  projectId,
  projectName: z.string(),
  to: z.string(),
  at: instant,
})

export const reviewResponse = z.object({
  /** The window's own bounds, as days in the account's zone. */
  from: calendarDate,
  to: calendarDate,
  /** Leaves only: a parent's derived change is not a thing anybody did. */
  projects: z.array(
    z.object({
      projectId: projectId,
      projectName: z.string(),
      finished: z.array(reviewTask),
      started: z.array(reviewTask),
      dropped: z.array(reviewTask),
      /** Parents whose every subtask closed in the window: a heading, not a count. */
      closedParents: z.array(reviewTask),
    }),
  ),
  /** The nodes whose stage changed in the window, newest first. */
  stagesMoved: z.array(stageMove),
})
export type ReviewResponse = z.infer<typeof reviewResponse>

/**
 * The weeks under review, newest first, back to the one the workspace's first change is in: each
 * by its Monday, with how many leaves it finished.
 */
export const reviewWeeksResponse = z.object({
  weeks: z.array(z.object({ from: calendarDate, finished: z.number().int() })),
})

export const reviewQuery = viewQuery('review', {
  from: calendarDate.optional(),
  to: calendarDate.optional(),
}).refine(windowIsBounded, { message: WINDOW_REFUSED, path: ['to'] })

/** One day's tasks, for the wrap-up of a day. */
export const dayQuery = viewQuery('day', { day: askedDay })

/** How a task that is still open moved on. */
export const dayTaskMove = {
  /** As the day ended. */
  status: taskStatus,
  /** As the day found it; null when only the stage moved. */
  fromStatus: taskStatus.nullable(),
  /** Stage names; null when the stage did not move. */
  stage: z.object({ from: z.string().nullable(), to: z.string().nullable() }).nullable(),
}

const dayTask = { id: taskId, title: z.string(), projectId, projectName: z.string(), at: instant }

/**
 * A day of the account's, read from the change log. Each task is listed once, by how the day left
 * it against how the day found it; one that ended the day as it began is not listed. What happens
 * later does not change it, though a task deleted since is gone from it.
 */
export const dayResponse = z.object({
  day: calendarDate,
  /** Leaves finished, by project, with the parents that closed with them as headings. */
  projects: z.array(
    z.object({
      projectId,
      projectName: z.string(),
      finished: z.array(reviewTask),
      closedParents: z.array(reviewTask),
    }),
  ),
  /** Changed status or stage and still open. */
  moved: z.array(
    z.object({
      ...dayTask,
      ...dayTaskMove,
    }),
  ),
  dropped: z.array(z.object(dayTask)),
})
export type DayResponse = z.infer<typeof dayResponse>

/** A window's deadlines pushed later: the review's "Pushed back". */
export const pushedQuery = viewQuery('pushed', { from: calendarDate, to: calendarDate }).refine(
  windowIsBounded,
  { message: WINDOW_REFUSED, path: ['to'] },
)

/**
 * A leaf whose deadline went later in the window, once however many times it moved: from its
 * deadline before the first move in the window to the one after the last.
 */
export const pushedResponse = z.object({
  tasks: z.array(
    z.object({ id: taskId, title: z.string(), projectId, from: instant, to: instant }),
  ),
})

/**
 * Wrapping up a day: what was open and planned for it when it ended, and had nothing done to it
 * that day. Each task is answered as it is now.
 */
export const untouchedPlanQuery = viewQuery('untouched-plan', { day: askedDay })
export const untouchedPlanResponse = z.object({ tasks: z.array(taskResponse) })

/** The review's "Untouched": backlog leaves nothing has happened to in eight weeks. */
export const untouchedQuery = viewQuery('untouched', {
  /** Every one, for "N more" opened; otherwise the first `UNTOUCHED_LISTED`. */
  all: z.literal('true').optional(),
})
export const UNTOUCHED_WEEKS = 8
/** How many are listed; the rest are counted, for "N more". */
export const UNTOUCHED_LISTED = 10
export const untouchedResponse = z.object({
  tasks: z.array(taskResponse),
  total: z.number().int().nonnegative(),
})

// Display order. Which segment wins for a task matching several is decided in `listToday`'s SQL.
const TODAY_SEGMENTS = ['overdue', 'today', 'in_progress'] as const

export const todayTaskResponse = taskResponse.extend({
  projectName: z.string(),
  parentTitle: z.string().nullable(),
  /** Root first, parent last; empty for a task directly under its project. */
  path: z.array(pathStep),
  segment: z.enum(TODAY_SEGMENTS),
  /** Unfinished blockers. */
  blockedBy: z.array(dependencyRef),
  /** A parent's children, for the square it wears where a leaf has its status. Null on a leaf. */
  children: childCounts.nullable(),
})
export type TodayTaskResponse = z.infer<typeof todayTaskResponse>

export const todayResponse = z.object({ tasks: z.array(todayTaskResponse) })

/**
 * A leaf that could be started now: to do, waiting for nothing unfinished and not planned for a
 * later day, in an unarchived project. What Today and the Workbench recommend as the next move.
 */
export const readyTaskResponse = taskResponse.extend({
  projectName: z.string(),
  path: z.array(pathStep),
})
export type ReadyTaskResponse = z.infer<typeof readyTaskResponse>

export const readyResponse = z.object({ tasks: z.array(readyTaskResponse) })

/** One project's movement: counts, never a ratio. Days are in the account's zone. */
export const projectMovementResponse = z.object({
  projectId: projectId,
  projectName: z.string(),
  doneThisWeek: z.number().int().nonnegative(),
  remaining: z.number().int().nonnegative(),
  /** Leaves under way, for the overview's card. */
  inProgress: z.number().int().nonnegative(),
  /** Its progress, "19 of 31": the leaves done, of those neither in the backlog nor cancelled. */
  done: z.number().int().nonnegative(),
  counted: z.number().int().nonnegative(),
  /** Open and due before today: deadlines missed, given another day or not. */
  overdue: z.number().int().nonnegative(),
  lastActivityOn: calendarDate.nullable(),
  quietDays: z.number().int().nonnegative().nullable(),
  /** The day of the next open deadline from today on. */
  nextDueOn: calendarDate.nullable(),
})
export type ProjectMovementResponse = z.infer<typeof projectMovementResponse>

export const movementResponse = z.object({ projects: z.array(projectMovementResponse) })

/** A task as a search finds it: what its result says and where it goes, without its notes. */
export const searchTaskResponse = taskResponse.omit({ notes: true }).extend({
  projectName: z.string(),
  parentTitle: z.string().nullable(),
  /** Archived projects are searched too; the result says so. */
  projectArchived: z.boolean(),
})
export type SearchTaskResponse = z.infer<typeof searchTaskResponse>

export const searchTasksResponse = z.object({
  tasks: z.array(searchTaskResponse),
  page: pageInfo,
})

// No reorder event: a pure rank change is not logged. A parent's `status_changed` carries
// `derived: true` in its payload: the log says it happened, the review does not count it.
export const TASK_EVENT_TYPES = [
  'created',
  'status_changed',
  'due_changed',
  'scheduled_changed',
  'moved',
  'title_changed',
  'notes_changed',
  // Logged on the waiting task.
  'dependency_added',
  'dependency_removed',
  'deleted',
  // A leaf got its first subtask, or a parent lost its last one.
  'became_parent',
  'became_leaf',
  // From one of the project's stages to another, by name.
  'stage_changed',
  // The stage it is at was renamed in Edit stages: the same stage, a new name.
  'stage_renamed',
  // From one member to another, or to or from nobody, by id and name.
  'assignee_changed',
] as const
export type TaskEventType = (typeof TASK_EVENT_TYPES)[number]

export type CreateTaskBody = z.infer<typeof createTaskBody>
export type UpdateTaskBody = z.infer<typeof updateTaskBody>
export type TaskPosition = {
  projectId: ProjectId
  parentId: TaskId | null
  beforeId?: TaskId | undefined
  afterId?: TaskId | undefined
}
export type TaskResponse = z.infer<typeof taskResponse>
