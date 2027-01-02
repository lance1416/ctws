import type {
  CalendarEntry,
  DependencyRef,
  ReadyTaskResponse,
  SearchTaskResponse,
  TaskId,
  TaskResponse,
  TodayTaskResponse,
  UserId,
  Who,
} from '@ctws/contracts'
import { isoOrNull } from '../../platform/values'
import { dayEntry } from '../../shell/calendar'
import { signed } from '../../shell/members'
import type { CalendarRow, ReadyTask, SearchTask, TodayTask } from './queries'
import type { Task } from './tables'

/** Who reads the tasks, and the people that they name. */
export type ReaderAndNames = { by: UserId; who: ReadonlyMap<UserId, Who> }

export function toTaskResponse(t: Task, { by, who }: ReaderAndNames): TaskResponse {
  return {
    id: t.id,
    projectId: t.projectId,
    parentId: t.parentId,
    title: t.title,
    notes: t.notes,
    status: t.status,
    scheduledOn: t.scheduledOn,
    dueAt: isoOrNull(t.dueAt),
    rank: t.rank,
    stageId: t.stageId,
    stageSince: isoOrNull(t.stageSince),
    completedAt: isoOrNull(t.completedAt),
    repeat: t.repeat,
    nextId: t.nextId,
    assignee: (t.assigneeId && who.get(t.assigneeId)) || null,
    isNewToMe: t.assigneeId === by && t.assignedById !== by && t.assigneeSeenAt === null,
    ...signed(t, who),
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  }
}

export function toTodayResponse(
  t: TodayTask,
  blockers: Map<TaskId, DependencyRef[]>,
  reader: ReaderAndNames,
): TodayTaskResponse {
  return {
    ...toTaskResponse(t, reader),
    projectName: t.projectName,
    parentTitle: t.parentTitle,
    path: t.path,
    segment: t.segment,
    blockedBy: blockers.get(t.id) ?? [],
    children: t.children,
  }
}

export function toReadyResponse(t: ReadyTask, reader: ReaderAndNames): ReadyTaskResponse {
  return { ...toTaskResponse(t, reader), projectName: t.projectName, path: t.path }
}

export function toSearchResponse(t: SearchTask, reader: ReaderAndNames): SearchTaskResponse {
  const { notes: _, ...summary } = toTaskResponse(t, reader)
  return {
    ...summary,
    projectName: t.projectName,
    parentTitle: t.parentTitle,
    projectArchived: t.projectArchived,
  }
}

export function toCalendarEntry(
  r: CalendarRow,
  { who }: Pick<ReaderAndNames, 'who'>,
): CalendarEntry {
  return dayEntry({
    // A task can be both planned and due: two entries, told apart by `kind`.
    type: 'task',
    id: r.id,
    kind: r.kind,
    day: r.day,
    title: r.title,
    projectId: r.projectId,
    projectName: r.projectName,
    done: r.done,
    assignee: (r.assigneeId && who.get(r.assigneeId)) || null,
  })
}
