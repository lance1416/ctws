import type { OrganisationResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useCloseInspector } from '../../../shell/inspector'
import { useNoteDrafts } from '../../../shell/notes'
import { ThingMenu } from '../../../shell/thing'
import { deleteOrganisation, organisationsQuery } from '../api'
import { forgetNotes } from '../hooks/useOrganisationNotes'

/** What goes with an organisation, and what stays. */
function deleteQuestion(o: Pick<OrganisationResponse, 'name' | 'roleCount'>): string {
  const roles =
    o.roleCount === 0
      ? ''
      : o.roleCount === 1
        ? ' 1 person loses a role there.'
        : ` ${o.roleCount} people lose a role there.`
  return `Delete ${o.name}? Its notes, resources and connections go, and the reasons written on them.${roles} The people, projects, tasks, meetings and messages themselves stay. This cannot be undone.`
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
  return (
    <ThingMenu
      thing={{ type: 'organisation', id: o.id, title: o.name }}
      className={className}
      remove={{
        question: deleteQuestion(o),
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
