import type { NoteId, TaskId, TaskResponse } from '@ctws/contracts'
import { forgetForm } from '../../../platform/forms/saves'
import type { NoteDrafts, Written } from '../../../platform/notes/noteDrafts'

/** A task's id where its notes are held while they are written. */
export const notesId = (id: TaskId) => id as string as NoteId
/** Where its title is kept while it is not saved. */
export const titleKey = (id: TaskId) => `task:${id}:title`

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

/** The task was deleted: there is nothing left to write either to. */
export function forgetTask(drafts: NoteDrafts, id: TaskId): void {
  drafts.deleted(notesId(id))
  forgetForm(titleKey(id))
}
