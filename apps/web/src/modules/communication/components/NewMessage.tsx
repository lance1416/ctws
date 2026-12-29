import {
  idFrom,
  organisationId,
  personId,
  projectId as projectIdOf,
  type ObjectType,
  type ProjectId,
} from '@ctws/contracts'
import { useNavigate } from 'react-router-dom'
import { usePeople } from '../../people'
import { COMMUNICATION_ID } from '../logic/id'
import { LogMessage } from './LogMessage'
import { relatedOrgs, type FormParty } from '../logic/parties'

/**
 * `N X`, Log a message on a page's head, a block's `+`: logged from a person or an
 * organisation, it is with them already, and with where the person works now; from a project, it
 * is filed there. Made from Communication itself, its page opens once logged.
 */
export function NewMessage({
  projectId,
  about,
  onClose,
  opens,
  name,
  onMade,
}: {
  projectId: ProjectId | null
  about: { type: ObjectType; id: string; title: string } | null
  onClose: () => void
  opens: boolean
  name: string | null
  onMade: (id: string) => void
}) {
  const navigate = useNavigate()
  const people = usePeople()
  // Wait for the people, so someone's employer is there from the first draw.
  if (about?.type === 'person' && !people.data) return null
  let parties: FormParty[] = []
  if (about?.type === 'organisation')
    parties = [
      { type: 'organisation', id: idFrom(organisationId, about.id), name: about.title, role: null },
    ]
  if (about?.type === 'person') {
    const person = people.data?.find((p) => p.id === about.id)
    const email = person?.channels.find((c) => c.kind === 'email')?.value ?? null
    parties = relatedOrgs(
      [
        {
          type: 'person',
          id: idFrom(personId, about.id),
          name: about.title,
          role: null,
          address: email,
        },
      ],
      person?.roles ?? [],
    )
  }
  const filed = projectId ?? (about?.type === 'project' ? idFrom(projectIdOf, about.id) : null)
  return (
    <LogMessage
      what={{ kind: 'new', parties, projectId: filed, subject: name ?? '' }}
      onClose={onClose}
      onMade={onMade}
      onDone={(saved) => {
        onClose()
        if (opens) navigate(`/${COMMUNICATION_ID}/threads/${saved.threadId}`)
      }}
    />
  )
}
