import type { ProjectResponse, UpdateProjectBody } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useValueInPlace, type ValueInPlace } from '../../platform/forms/useValueInPlace'
import { useUndo } from '../../platform/ui/undo'
import { projectKeys, updateProject } from './api'

/** What a project is for and the day it should end by, each changed where it is read, with Undo. */
export function useProjectValues(project: ProjectResponse) {
  return {
    purpose: useOne(project, 'purpose', 'Purpose'),
    endDate: useOne(project, 'endDate', 'End date'),
  }
}

function useOne(
  project: ProjectResponse,
  field: 'purpose' | 'endDate',
  label: string,
): ValueInPlace<string | null> {
  const say = useUndo()
  const is = project[field]
  const send = (value: string | null, going = false) =>
    updateProject(
      project.id,
      { [field]: value } as UpdateProjectBody,
      going ? { keepalive: true } : {},
    )
  const takeBack = useMutation({
    mutationFn: (value: string | null) => send(value),
    meta: { changes: ['project'], awaits: [projectKeys.all], ownsError: true },
  })
  return useValueInPlace<string | null>({
    key: `project:${project.id}:${field}`,
    name: project.name,
    is,
    write: async (next, going) => {
      await send(next, going)
      say.offer({
        said: `${label} ${next === null ? 'removed' : is === null ? 'added' : 'changed'}`,
        undo: () => takeBack.mutateAsync(is),
      })
    },
    meta: { changes: ['project'], awaits: [projectKeys.all] },
  })
}
