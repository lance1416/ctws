import type { TaskResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import type { NoteHost } from '../../../platform/notes/noteDrafts'
import { useNoteDrafts, useUnsavedNote, written } from '../../../shell/notes'
import { taskKeys } from '../api'
import { asTitle, saveWritten, titleId, type WrittenTask } from './taskDrafts'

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
        asTitle(await saveWritten(drafts, task.id, title ? { title } : {}, how)),
      ),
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
