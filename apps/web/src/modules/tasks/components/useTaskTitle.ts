import type { TaskResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '../../../platform/http/api'
import type { NoteHost } from '../../../platform/notes/noteDrafts'
import { useNoteDrafts, useUnsavedNote, written } from '../../../shell/notes'
import { patchTask, taskKeys } from '../api'
import { asTitle, titleId, type WrittenTask } from './taskDrafts'

/**
 * A task's title that could not be sent as it was left, or was still being typed as the page went:
 * held with the notes not yet saved, and sent as they are, until the server has it.
 */
export function useTaskTitle(task: TaskResponse): {
  /** Null when nothing is held. */
  held: string | null
  hold: (next: string) => void
} {
  const qc = useQueryClient()
  const drafts = useNoteDrafts()
  const key = `task-title:${task.id}`
  const unsaved = useUnsavedNote(titleId(task.id), key)
  const host: NoteHost<WrittenTask> = {
    patch: ({ title }, how) =>
      written(qc, ['task'], async () =>
        // Never blank: the box puts an emptied title back.
        asTitle(await patchTask(task.id, title ? { title } : {}, how)),
      ).catch((e: unknown) => {
        // Its task was deleted: there is nothing to name.
        if (e instanceof ApiError && e.status === 404) drafts.deleted(titleId(task.id))
        throw e
      }),
    saved: ({ task: saved }) => qc.setQueryData(taskKeys.one(saved.id), saved),
  }
  return {
    held: unsaved?.state.text.title ?? null,
    hold: (next) => {
      const draft = drafts.take(asTitle(task), key, host)
      drafts.write(draft, { title: next })
      // No editor of its own shows it: it goes at once, in a request that outlives the page.
      drafts.closed(draft)
    },
  }
}
