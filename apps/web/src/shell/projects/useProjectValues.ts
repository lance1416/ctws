import type { ProjectColor, ProjectResponse } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import type { ValueInPlace } from '../../platform/forms/useValueInPlace'
import { saidOf, useThingValue } from '../thing'
import { archivedProjectsQuery, projectKeys, projectsQuery, updateProject } from './api'

/** What a project's square shows. */
export type Look = { color: ProjectColor; initials: string }

type Values = Pick<ProjectResponse, 'name' | 'color' | 'initials' | 'purpose' | 'endDate'>

/** What a project's head says of it, each value changed there and saved at once, with Undo. */
export function useProjectValues(project: ProjectResponse) {
  return {
    /** Renamed, it keeps its initials. */
    name: useOne(
      project,
      'name',
      project.name,
      (name) => ({ name }),
      () => 'Renamed',
    ),
    look: useOne<Look>(
      project,
      'look',
      { color: project.color, initials: project.initials },
      (look) => look,
      (was, next) =>
        was.initials === next.initials
          ? 'Colour changed'
          : was.color === next.color
            ? 'Initials changed'
            : 'Colour and initials changed',
    ),
    purpose: useOne(
      project,
      'purpose',
      project.purpose,
      (purpose) => ({ purpose }),
      saidOf('Purpose'),
    ),
    endDate: useOne(
      project,
      'endDate',
      project.endDate,
      (endDate) => ({ endDate }),
      saidOf('End date'),
    ),
  }
}

export type ProjectValues = ReturnType<typeof useProjectValues>

function useOne<V>(
  project: ProjectResponse,
  id: string,
  is: V,
  patch: (value: V) => Partial<Values>,
  says: (was: V, next: V) => string,
): ValueInPlace<V> {
  const qc = useQueryClient()
  return useThingValue<V>({
    thing: { type: 'project', id: project.id, title: project.name },
    id,
    is,
    says,
    send: async (next, init) => {
      await updateProject(project.id, patch(next), init)
      for (const { queryKey } of [projectsQuery(), archivedProjectsQuery()])
        qc.setQueryData<ProjectResponse[]>(queryKey, (all) =>
          all?.map((p) => (p.id === project.id ? { ...p, ...patch(next) } : p)),
        )
    },
    awaits: [projectKeys.all],
  })
}
