import type { NoteId, TaskId, TaskResponse, UpdateTaskBody } from '@ctws/contracts'
import { ApiError, type CallOptions } from '../../../platform/http/api'
import type { NoteDrafts, Written } from '../../../platform/notes/noteDrafts'
import { patchTask } from '../api'

/**
 * A task's ids where the texts being written are held, one for its notes and one for its title:
 * each is saved on its own.
 */
const notesId = (id: TaskId) => id as string as NoteId
export const titleId = (id: TaskId) => `title:${id}` as NoteId

/** A task as something written, with the task itself for where its saves show. */
export type WrittenTask = Written & { task: TaskResponse }

/** Its notes are the body, and it has no title there. */
export const asNotes = (task: TaskResponse): WrittenTask => ({
  id: notesId(task.id),
  title: null,
  body: task.notes ?? '',
  updatedAt: task.updatedAt,
  task,
})

/** Its title alone. */
export const asTitle = (task: TaskResponse): WrittenTask => ({
  id: titleId(task.id),
  title: task.title,
  body: '',
  updatedAt: task.updatedAt,
  task,
})

/** The task was deleted: there is nothing left to write either to. */
export function forgetTask(drafts: NoteDrafts, id: TaskId): void {
  drafts.deleted(notesId(id))
  drafts.deleted(titleId(id))
}

export async function saveWritten(
  drafts: NoteDrafts,
  id: TaskId,
  body: UpdateTaskBody,
  how: CallOptions,
): Promise<TaskResponse> {
  try {
    return await patchTask(id, body, how)
  } catch (e) {
    // Deleted, as with the task it was under.
    if (e instanceof ApiError && e.status === 404) forgetTask(drafts, id)
    throw e
  }
}
