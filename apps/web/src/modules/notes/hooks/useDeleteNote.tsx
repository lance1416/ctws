import type { NoteResponse } from '@ctws/contracts'
import { useState } from 'react'
import { refusalText } from '../../../platform/http/retry'
import { DeleteConfirm } from '../../../platform/ui/DeleteConfirm'
import { useUndo } from '../../../platform/ui/undo'
import { useDestroy } from '../../../shell/detail'
import { goesWords, useGoes } from '../../../shell/links'
import { useNoteDrafts } from '../../../shell/notes'
import { deleteNote, noteKeys } from '../api'

/** Deleting a note, from any "…": it asks first. `question` is drawn by whoever asks. */
export function useDeleteNote(note: Pick<NoteResponse, 'id'> | null, onDeleted: () => void) {
  const drafts = useNoteDrafts()
  const say = useUndo()
  const taken = useGoes('note')
  // As it was called when asked: gone, its words may go before the question does.
  const [asking, setAsking] = useState<string | null>(null)
  const drop = useDestroy({
    type: 'note',
    id: note?.id ?? '',
    remove: async () => {
      if (!note) return
      await deleteNote(note.id)
      drafts.deleted(note.id)
    },
    awaits: [noteKeys.all],
    onDone: () => {
      setAsking(null)
      say.note(`Deleted ${asking}`)
      onDeleted()
    },
  })
  const run = () =>
    drop.mutate(undefined, {
      onError: (e) => {
        setAsking(null)
        say.failed(run, refusalText(e), `Couldn’t delete ${asking}.`)
      },
    })
  return {
    ask: (title: string) => {
      if (!note) return
      taken.ask(note.id)
      setAsking(title)
    },
    question: asking !== null && (
      <DeleteConfirm
        label={`Delete ${asking}`}
        message={`Delete ${asking}? The note goes, with everything written in it.${taken.goes ? goesWords(taken.goes) : ''} The people and things it mentions stay. This cannot be undone.`}
        confirm={`Delete ${asking}`}
        busy={taken.goes === null || drop.isPending}
        onConfirm={run}
        onCancel={() => setAsking(null)}
      />
    ),
  }
}
