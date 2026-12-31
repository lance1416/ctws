import type { OrganisationResponse } from '@ctws/contracts'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { backWords } from '../../../shell/deletions'
import { useCloseInspector } from '../../../shell/inspector'
import { type Goes, goesWith, goesWords, namedWords } from '../../../shell/links'
import { useNoteDrafts } from '../../../shell/notes'
import { ThingMenu } from '../../../shell/thing'
import { deleteOrganisation, organisationsQuery } from '../api'
import { forgetNotes } from '../hooks/useOrganisationNotes'

/** What goes with an organisation, and what stays. */
export function deleteQuestion(
  o: Pick<OrganisationResponse, 'name' | 'roleCount'>,
  goes: Goes,
): string {
  const roles =
    o.roleCount === 0
      ? ''
      : o.roleCount === 1
        ? ' 1 person loses a job there.'
        : ` ${o.roleCount} people lose a job there.`
  return `Delete ${o.name}? Its details and profile notes go.${goesWords(goes)}${roles}${namedWords(goes, 'Its')} The people, notes, projects, tasks, meetings and messages themselves stay. ${backWords('organisation')}`
}

/** The "…" of an organisation. */
export function OrganisationMore({
  organisation: o,
  onDeleted,
  className,
}: {
  organisation: OrganisationResponse
  onDeleted: () => void
  className?: string | undefined
}) {
  const drafts = useNoteDrafts()
  const qc = useQueryClient()
  return (
    <ThingMenu
      thing={{ type: 'organisation', id: o.id, title: o.name }}
      className={className}
      remove={{
        question: async () =>
          deleteQuestion(o, await goesWith(qc, { type: 'organisation', id: o.id })),
        run: () => deleteOrganisation(o.id),
        onDeleted: () => {
          forgetNotes(drafts, o.id)
          onDeleted()
        },
      }}
    />
  )
}

/** The same in the inspector, whose head has it. */
export function OrganisationPanelMore({
  id,
  className,
}: {
  id: string
  className?: string | undefined
}) {
  const close = useCloseInspector()
  const o = useQuery(organisationsQuery()).data?.find((x) => x.id === id)
  return o ? <OrganisationMore organisation={o} onDeleted={close} className={className} /> : null
}
