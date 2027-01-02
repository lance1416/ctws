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
import type { CalendarRow, ReadyTask, SearchTask, TodayTask } from './queries'
import type { Task } from './tables'

/** Who reads the tasks, and the people that they name. */
export type Seen = { by: UserId; who: ReadonlyMap<UserId, Who> }

export function toTaskResponse(t: Task, { by, who }: Seen): TaskResponse {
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
    createdAt: t.createdAt.toISOString(),
    updatedAt: t.updatedAt.toISOString(),
  }
}

export function toTodayResponse(
  t: TodayTask,
  blockers: Map<TaskId, DependencyRef[]>,
  seen: Seen,
): TodayTaskResponse {
  return {
    ...toTaskResponse(t, seen),
    projectName: t.projectName,
    parentTitle: t.parentTitle,
    path: t.path,
    segment: t.segment,
    blockedBy: blockers.get(t.id) ?? [],
    children: t.children,
  }
}

export function toReadyResponse(t: ReadyTask, seen: Seen): ReadyTaskResponse {
  return { ...toTaskResponse(t, seen), projectName: t.projectName, path: t.path }
}

export function toSearchResponse(t: SearchTask, seen: Seen): SearchTaskResponse {
  const { notes: _, ...summary } = toTaskResponse(t, seen)
  return {
    ...summary,
    projectName: t.projectName,
    parentTitle: t.parentTitle,
    projectArchived: t.projectArchived,
  }
}

export function toCalendarEntry(r: CalendarRow): CalendarEntry {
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
  })
}
