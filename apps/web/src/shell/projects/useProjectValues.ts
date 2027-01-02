import type { ProjectColor, ProjectResponse, UpdateProjectBody } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import type { ValueInPlace } from '../../platform/forms/useValueInPlace'
import { ifStill } from '../../platform/http/ifStill'
import { saidOf, useThingValue } from '../thing'
import { orGone } from '../../platform/forms/saves'
import {
  archivedProjectsQuery,
  projectKeys,
  projectsQuery,
  readProject,
  updateProject,
} from './api'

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
      async () => {
        const now = await orGone(readProject(project.id))
        return now && { value: now.purpose }
      },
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
  read?: () => Promise<{ value: V } | null>,
): ValueInPlace<V> {
  const qc = useQueryClient()
  const write = async (body: UpdateProjectBody, value: V, init: { keepalive?: true }) => {
    await updateProject(project.id, body, init)
    for (const { queryKey } of [projectsQuery(), archivedProjectsQuery()])
      qc.setQueryData<ProjectResponse[]>(queryKey, (all) =>
        all?.map((p) => (p.id === project.id ? { ...p, ...patch(value) } : p)),
      )
  }
  return useThingValue<V>({
    thing: { type: 'project', id: project.id, title: project.name },
    id,
    is,
    says,
    ...(read ? { read } : {}),
    send: (next, init) => write(patch(next), next, init),
    undo: (was, next) => write({ ...patch(was), ...ifStill(patch(next)) }, was, {}),
    awaits: [projectKeys.all],
  })
}
