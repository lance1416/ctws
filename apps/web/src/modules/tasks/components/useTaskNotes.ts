import type { TaskId, TaskResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { useUnsavedNote, written } from '../../../shell/notes'
import { type HeldNotes, useHeldNotes } from '../../../shell/thing'
import { patchTask, taskKeys } from '../api'
import { asNotes, notesId } from './taskDrafts'

const keyOf = (id: TaskId) => `task:${id}`

/**
 * A task's notes as they are written, held and saved with every other note: one save at a time, the
 * last words sent as the pane or the page goes, and a failure said until it is mended.
 */
export function useTaskNotes(task: TaskResponse): HeldNotes {
  const qc = useQueryClient()
  return useHeldNotes(asNotes(task), keyOf(task.id), {
    patch: ({ body = '' }, { from, ...how }) =>
      written(qc, ['task'], async () => {
        const saved = asNotes(await patchTask(task.id, { notes: body, from }, how))
        // Blank notes are kept as none: the lines begun here stay.
        return saved.body === '' && body.trim() === '' ? { ...saved, body } : saved
      }),
    saved: ({ task: saved }) => qc.setQueryData(taskKeys.one(saved.id), saved),
  })
}

/** Whether its notes have words that are not saved, or not known to be. */
export const useHasUnsavedNotes = (id: TaskId): boolean =>
  useUnsavedNote(notesId(id), keyOf(id)) !== null
