import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import type { ReactElement } from 'react'
import { PageHeadWaiting } from '../../../platform/ui/PageHeadWaiting'
import { idFrom, personId, projectId, type PersonResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { DangerZone } from '../../../platform/ui/DangerZone'
import { DeletedNotice } from '../../../shell/detail'
import { useSubjectOf } from '../../../shell/layout'
import { useForgetWhenGone, useRecordRecent } from '../../../shell/search'
import { peopleQuery } from '../api'
import { DeletePerson } from '../components/DeletePerson'
import { PersonEditor } from '../components/PersonEditor'
import { useNarrowed } from '../hooks/useNarrowed'
import { PersonPage } from './PersonPage'

/** The person the address names, or that there is no such person. */
function useAddressed(): {
  person: PersonResponse | undefined
  id: string | undefined
  gone: boolean
  /** The people are still being read. */
  reading: boolean
  /** They could not be read. */
  unread: ReactElement | null
} {
  const { id } = useParams()
  const people = useQuery(peopleQuery())
  const person = id ? people.data?.find((p) => p.id === idFrom(personId, id)) : undefined
  return {
    person,
    id,
    gone: people.isSuccess && !person,
    reading: people.isPending,
    unread: isUnread(people) ? (
      <BlockFailed what="person" onRetry={() => void people.refetch()} />
    ) : null,
  }
}

/** `/people/:id`: their page, or what happened to them. */
export function Person() {
  const { person, id, gone, reading, unread } = useAddressed()
  useForgetWhenGone('person', id ?? null, gone)
  useSubjectOf(person ? { type: 'person', id: person.id, title: person.name } : null)
  useRecordRecent(
    person
      ? {
          type: 'person',
          id: person.id,
          title: person.name,
          to: `/people/${person.id}`,
          kind: 'Person',
        }
      : null,
  )
  if (gone && id) return <DeletedNotice type="person" id={id} />
  if (!person) return reading ? <PageHeadWaiting round /> : unread
  return <PersonPage key={person.id} person={person} />
}

/**
 * `/people/new`: someone written down in full, in the main area. Created, their page opens; or,
 * written down from a project, it is back.
 */
export function PersonNew() {
  const navigate = useNavigate()
  const narrowing = useNarrowed()
  const [params] = useSearchParams()
  const project = params.get('project')
  // The name typed in a project's picker, carried in the history entry rather than the address.
  const named = (useLocation().state as { name?: unknown } | null)?.name
  return (
    <PersonEditor
      person={null}
      projectId={project ? idFrom(projectId, project) : null}
      typedName={typeof named === 'string' ? named : null}
      cancelTo={project ? `/projects/${project}` : `/people${narrowing}`}
      onSaved={(id) => navigate(project ? `/projects/${project}` : `/people/${id}${narrowing}`)}
    />
  )
}

/** `/people/:id/edit`: the same form, filled, and delete at its foot. */
export function PersonEdit() {
  const { person, id, gone, unread } = useAddressed()
  const navigate = useNavigate()
  const narrowing = useNarrowed()
  if (gone && id) return <DeletedNotice type="person" id={id} />
  if (!person) return unread
  const page = `/people/${person.id}${narrowing}`
  return (
    <PersonEditor key={person.id} person={person} cancelTo={page} onSaved={() => navigate(page)}>
      <DangerZone>
        <DeletePerson person={person} onDeleted={() => navigate('/people')} />
      </DangerZone>
    </PersonEditor>
  )
}
