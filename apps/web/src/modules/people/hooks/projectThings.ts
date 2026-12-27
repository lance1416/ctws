import type { PersonId, ProjectId } from '@ctws/contracts'
import { avatarInitials, workplaceOf } from '@ctws/core'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { inTurn } from '../../../platform/http/inTurn'
import type { OwnThings } from '../../../shell/contract'
import { patchPerson, peopleKeys, peopleQuery } from '../api'
import { PEOPLE_ID } from '../logic/id'

/**
 * The people on a project. Who is on a project is changed here only: someone already written down
 * is put on it or taken off, and someone new is written down on it.
 */
export function useProjectPeople(projectId: ProjectId): OwnThings {
  const qc = useQueryClient()
  const navigate = useNavigate()
  const people = useQuery(peopleQuery())
  const all = people.data ?? []
  const on = all.filter((p) => p.projects.some((project) => project.id === projectId))
  const key = [...peopleKeys.all, 'on-project', projectId]
  const move = useMutation({
    mutationKey: key,
    mutationFn: ({ id, onIt }: { id: string; onIt: boolean }) =>
      // Their projects go as a whole list: from what they are once the write before is in.
      inTurn(`projects-of:${id}`, async () => {
        const { queryKey } = peopleQuery()
        const now = qc.getQueryData(queryKey) ?? all
        const others = (now.find((p) => p.id === id)?.projects ?? [])
          .map((p) => p.id)
          .filter((p) => p !== projectId)
        const saved = await patchPerson(id as PersonId, {
          projectIds: onIt ? [...others, projectId] : others,
        })
        await qc.cancelQueries({ queryKey })
        qc.setQueryData(queryKey, (list) => list?.map((p) => (p.id === saved.id ? saved : p)))
      }),
    meta: { changes: ['person', 'project'], awaits: [peopleKeys.all], ownsError: true },
  })
  return {
    things: on.map((p) => ({
      id: p.id,
      title: p.name,
      initials: avatarInitials(p),
      avatarId: p.avatarId,
      fact: workplaceOf(p),
    })),
    isPending: people.isPending,
    isError: people.isError,
    retry: () => void people.refetch(),
    join: {
      add: (id) => move.mutate({ id, onIt: true }),
      remove: (id) => move.mutate({ id, onIt: false }),
      // Written down in full on their own page, then back to the project.
      make: (name) => navigate(`/${PEOPLE_ID}/new?project=${projectId}`, { state: { name } }),
      busy: move.isPending,
      key,
      error: move.isError
        ? move.variables.onIt
          ? 'Couldn’t put them on the project. Try again.'
          : 'Couldn’t take them off the project. Try again.'
        : null,
    },
  }
}
