import { PageHeadWaiting } from '../../../platform/ui/PageHeadWaiting'
import {
  idFrom,
  personId,
  projectId,
  type CreatePersonBody,
  type PersonResponse,
} from '@ctws/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useState } from 'react'
import { problemText } from '../../../platform/http/api'
import { makeOnce } from '../../../platform/http/makeOnce'
import { DangerZone } from '../../../platform/ui/DangerZone'
import { DeletedNotice } from '../../../shell/detail'
import { useSubjectOf } from '../../../shell/layout'
import { useForgetWhenGone, useRecordRecent } from '../../../shell/search'
import { createPerson, patchPerson, peopleKeys, peopleQuery, putRoles } from '../api'
import { DeletePerson } from '../components/DeletePerson'
import { PersonEditor, type PersonWrite } from '../components/PersonEditor'
import { PersonPage } from './PersonPage'

/** The person the address names, or that there is no such person. */
function useAddressed(): {
  person: PersonResponse | undefined
  id: string | undefined
  gone: boolean
  /** The people are still being read. */
  reading: boolean
} {
  const { id } = useParams()
  const people = useQuery(peopleQuery())
  const person = id ? people.data?.find((p) => p.id === idFrom(personId, id)) : undefined
  return { person, id, gone: people.isSuccess && !person, reading: people.isPending }
}

/** `/people/:id`: their page, or what happened to them. */
export function Person() {
  const { person, id, gone, reading } = useAddressed()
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
  if (!person) return reading ? <PageHeadWaiting round /> : null
  return <PersonPage key={person.id} person={person} />
}

/**
 * Writes a person, then their roles as a list of their own, then opens their page; or, written
 * down from a project, goes back to it.
 */
function useWritePerson(person: PersonResponse | null, back: string | null = null) {
  const navigate = useNavigate()
  const [make] = useState(() =>
    makeOnce(
      (body: PersonWrite['body']) => createPerson(body as CreatePersonBody),
      (made, body) => patchPerson(made.id, body),
    ),
  )
  return useMutation({
    mutationFn: async (write: PersonWrite) => {
      const rest = async (saved: PersonResponse) => {
        if (write.rolesChanged) await putRoles(saved.id, await write.roles())
      }
      if (!person) return make(write.body, rest)
      const saved = await patchPerson(person.id, write.body)
      await rest(saved)
      return saved
    },
    meta: { changes: ['person', 'organisation'], awaits: [peopleKeys.all], ownsError: true },
    onSuccess: (saved) => navigate(back ?? `/people/${saved.id}`),
  })
}

/** `/people/new`: someone written down in full, in the main area. */
export function PersonNew() {
  const [params] = useSearchParams()
  const project = params.get('project')
  // The name typed in a project's picker, carried in the history entry rather than the address.
  const named = (useLocation().state as { name?: unknown } | null)?.name
  const write = useWritePerson(null, project ? `/projects/${project}` : null)
  return (
    <PersonEditor
      person={null}
      projectId={project ? idFrom(projectId, project) : null}
      typedName={typeof named === 'string' ? named : null}
      busy={write.isPending}
      error={write.isError ? problemText(write.error) : null}
      cancelTo={project ? `/projects/${project}` : '/people'}
      onSubmit={(w) => write.mutate(w)}
    />
  )
}

/** `/people/:id/edit`: the same form, filled, and delete at its foot. */
export function PersonEdit() {
  const { person, id, gone } = useAddressed()
  const navigate = useNavigate()
  const write = useWritePerson(person ?? null)
  if (gone && id) return <DeletedNotice type="person" id={id} />
  if (!person) return null
  return (
    <PersonEditor
      key={person.id}
      person={person}
      busy={write.isPending}
      error={write.isError ? problemText(write.error) : null}
      cancelTo={`/people/${person.id}`}
      onSubmit={(w) => write.mutate(w)}
    >
      <DangerZone>
        <DeletePerson person={person} onDeleted={() => navigate('/people')} />
      </DangerZone>
    </PersonEditor>
  )
}
