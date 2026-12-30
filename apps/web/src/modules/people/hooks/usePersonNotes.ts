import type { NoteId, PersonId, PersonResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import type { NoteDrafts, Written } from '../../../platform/notes/noteDrafts'
import { written } from '../../../shell/notes'
import { type HeldNotes, useHeldNotes } from '../../../shell/thing'
import { patchPerson, peopleKeys } from '../api'

/** Its id where the texts being written are held. */
const notesId = (id: PersonId) => id as string as NoteId

type WrittenPerson = Written & { person: PersonResponse }

const asNotes = (p: PersonResponse): WrittenPerson => ({
  id: notesId(p.id),
  title: null,
  body: p.note ?? '',
  updatedAt: p.updatedAt,
  person: p,
})

/** A person's notes as they are written. */
export function usePersonNotes(p: PersonResponse): HeldNotes {
  const qc = useQueryClient()
  return useHeldNotes(asNotes(p), `person:${p.id}`, {
    patch: ({ body = '' }, { from, ...how }) =>
      written(qc, ['person'], async () => {
        const saved = asNotes(await patchPerson(p.id, { note: body, from }, how))
        // Blank notes are kept as none: the lines begun here stay.
        return saved.body === '' && body.trim() === '' ? { ...saved, body } : saved
      }),
    saved: ({ person: saved }) =>
      qc.setQueryData<PersonResponse[]>(peopleKeys.list, (all) =>
        all?.map((x) => (x.id === saved.id ? saved : x)),
      ),
  })
}

/** They were deleted: there is nothing left to write their notes to. */
export const forgetNotes = (drafts: NoteDrafts, id: PersonId) => drafts.deleted(notesId(id))
