import type { TaskId, TaskResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { type DraftState, savingWords } from '../../../platform/notes/noteDrafts'
import { useNoteDraft, useNoteDrafts, useUnsavedNote, written } from '../../../shell/notes'
import { patchTask, taskKeys } from '../api'
import { asNotes, notesId } from './taskDrafts'

const keyOf = (id: TaskId) => `task:${id}`

/**
 * A task's notes as they are written, held and saved with every other note: one save at a time, the
 * last words sent as the pane or the page goes, and a failure said until it is mended.
 */
export function useTaskNotes(task: TaskResponse): {
  text: string
  says: ReturnType<typeof savingWords>
  state: DraftState
  change: (next: string) => void
  retry: () => void
  /** Written over the whole window, or no longer. */
  fills: (full: boolean) => void
} {
  const qc = useQueryClient()
  const drafts = useNoteDrafts()
  const [draft, state] = useNoteDraft(asNotes(task), keyOf(task.id), {
    patch: ({ body = '' }, { from, ...how }) =>
      written(qc, ['task'], async () => {
        const saved = asNotes(await patchTask(task.id, { notes: body, from }, how))
        // Blank notes are kept as none: the lines begun here stay.
        return saved.body === '' && body.trim() === '' ? { ...saved, body } : saved
      }),
    saved: ({ task: saved }) => qc.setQueryData(taskKeys.one(saved.id), saved),
  })
  const { body } = state.text
  return {
    text: body,
    // Nothing written, and nothing to say of it.
    says: body === '' && !state.sending ? '' : savingWords(state),
    state,
    change: (next) => drafts.write(draft, { body: next }),
    retry: () => drafts.flush(draft, { again: true }),
    fills: (full) => drafts.fills(draft, full),
  }
}

/** Whether its notes have words that are not saved, or not known to be. */
export const useHasUnsavedNotes = (id: TaskId): boolean =>
  useUnsavedNote(notesId(id), keyOf(id)) !== null
