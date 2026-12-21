import type { NoteId, TaskId, TaskResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { ApiError } from '../../../platform/http/api'
import { type DraftState, savingWords, type Written } from '../../../platform/notes/noteDrafts'
import { useNoteDraft, useNoteDrafts, written } from '../../../shell/notes'
import { patchTask, taskKeys } from '../api'

/** A task's id where the notes being written are held: an id is one thing's alone, of any kind. */
export const draftId = (id: TaskId) => id as string as NoteId

/** A task as something written: its notes are the body, and it has no title there. */
const asWritten = (task: TaskResponse): Written & { task: TaskResponse } => ({
  id: draftId(task.id),
  title: null,
  body: task.notes ?? '',
  updatedAt: task.updatedAt,
  task,
})

/**
 * A task's notes as they are written, held and saved with every other note: one save at a time, the
 * last words sent as the pane or the page goes, and a failure said until it is mended.
 */
export function useTaskNotes(task: TaskResponse): {
  text: string
  says: ReturnType<typeof savingWords>
  error: DraftState['error']
  change: (next: string) => void
  retry: () => void
} {
  const qc = useQueryClient()
  const drafts = useNoteDrafts()
  const [draft, state] = useNoteDraft(asWritten(task), `task:${task.id}`, {
    patch: ({ body = '' }, how) =>
      written(qc, ['task'], async () => {
        try {
          // Blank notes are none.
          return asWritten(await patchTask(task.id, { notes: body.trim() ? body : null }, how))
        } catch (e) {
          // Deleted, as with the task it was under: there is nothing left to write them to.
          if (e instanceof ApiError && e.status === 404) drafts.deleted(draftId(task.id))
          throw e
        }
      }),
    saved: ({ task: saved }) => qc.setQueryData(taskKeys.one(saved.id), saved),
  })
  // Changed elsewhere (a mention renamed, another tab), and read again here.
  useEffect(() => {
    drafts.reread(draft, asWritten(task))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as the task is read again only.
  }, [task.notes, task.updatedAt])
  const { body } = state.text
  return {
    text: body,
    // Nothing written, and nothing to say of it.
    says: body === '' && !state.sending ? '' : savingWords(state),
    error: state.error,
    change: (next) => drafts.write(draft, { body: next }),
    retry: () => drafts.flush(draft, { again: true }),
  }
}
