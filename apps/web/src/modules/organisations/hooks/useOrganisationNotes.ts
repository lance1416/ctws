import type { NoteId, OrganisationId, OrganisationResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import type { NoteDrafts, Written } from '../../../platform/notes/noteDrafts'
import { written } from '../../../shell/notes'
import { type HeldNotes, useHeldNotes } from '../../../shell/thing'
import { organisationKeys, patchOrganisation } from '../api'

/** Its id where the texts being written are held. */
const notesId = (id: OrganisationId) => id as string as NoteId

type WrittenOrganisation = Written & { organisation: OrganisationResponse }

const asNotes = (o: OrganisationResponse): WrittenOrganisation => ({
  id: notesId(o.id),
  title: null,
  body: o.note ?? '',
  updatedAt: o.updatedAt,
  organisation: o,
})

/** An organisation's notes as they are written. */
export function useOrganisationNotes(o: OrganisationResponse): HeldNotes {
  const qc = useQueryClient()
  return useHeldNotes(asNotes(o), `organisation:${o.id}`, {
    patch: ({ body = '' }, { from, ...how }) =>
      written(qc, ['organisation'], async () => {
        const saved = asNotes(await patchOrganisation(o.id, { note: body, from }, how))
        // Blank notes are kept as none: the lines begun here stay.
        return saved.body === '' && body.trim() === '' ? { ...saved, body } : saved
      }),
    saved: ({ organisation: saved }) =>
      qc.setQueryData<OrganisationResponse[]>(organisationKeys.list, (all) =>
        all?.map((x) => (x.id === saved.id ? saved : x)),
      ),
  })
}

/** The organisation was deleted: there is nothing left to write its notes to. */
export const forgetNotes = (drafts: NoteDrafts, id: OrganisationId) => drafts.deleted(notesId(id))
