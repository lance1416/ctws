import type { TaskResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { type DraftState, savingWords } from '../../../platform/notes/noteDrafts'
import { useNoteDraft, useNoteDrafts, written } from '../../../shell/notes'
import { taskKeys } from '../api'
import { asNotes, saveWritten } from './taskDrafts'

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
  const [draft, state] = useNoteDraft(asNotes(task), `task:${task.id}`, {
    patch: ({ body = '' }, how) =>
      written(qc, ['task'], async () =>
        // Blank notes are none.
        asNotes(await saveWritten(drafts, task.id, { notes: body.trim() ? body : null }, how)),
      ),
    saved: ({ task: saved }) => qc.setQueryData(taskKeys.one(saved.id), saved),
  })
  // Changed elsewhere (a mention renamed, another tab), and read again here.
  useEffect(() => {
    drafts.reread(draft, asNotes(task))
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
