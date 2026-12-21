import type { ProjectId, TaskId, TaskPosition, TaskResponse } from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useUndo } from '../../../platform/ui/undo'
import { MoveToProject, useProjects } from '../../../shell/projects'
import { moveTask, patchTask, type ProjectTasks, projectTasksQuery, taskKeys } from '../api'
import { placeOf } from '../logic/tree/applyMove'

/**
 * Move to…: another project, or a parent there, with the way back to where it was. The Inbox is
 * offered to what is not in it.
 */
export function MoveTask({
  task,
  height,
  onClose,
}: {
  task: TaskResponse
  /** How many levels it takes with what is under it. */
  height: number
  onClose: () => void
}) {
  const qc = useQueryClient()
  const projects = useProjects().data ?? []
  const inInbox = projects.find((p) => p.id === task.projectId)?.isInbox === true
  const say = useUndo()
  const moveBack = useMutation({
    mutationFn: ({ id, back }: { id: TaskId; back: TaskPosition }) => moveTask(id, back),
    meta: { changes: ['task'], awaits: [taskKeys.all], ownsError: true },
  })
  const move = useMutation({
    mutationFn: ({ to, under }: { to: ProjectId; said: string; under?: TaskId }) =>
      patchTask(task.id, { projectId: to, parentId: under ?? null }),
    meta: { changes: ['task'], awaits: [taskKeys.all], ownsError: true },
    onMutate: () => {
      const list = qc.getQueryData<ProjectTasks>(projectTasksQuery(task.projectId).queryKey)
      return list ? placeOf(list.tasks, task.id, task.projectId) : null
    },
    onSuccess: (_, { said }, back) => {
      onClose()
      if (back) say.offer({ said, undo: () => moveBack.mutateAsync({ id: task.id, back }) })
    },
  })
  return (
    <MoveToProject
      of={{ type: 'task', id: task.id }}
      title={`Move “${task.title}” to`}
      // The inbox has no parents to put it under; any other project may, its own too.
      {...(inInbox ? { from: task.projectId } : { at: task.projectId })}
      height={height}
      busy={move.isPending}
      error={move.isError ? 'Couldn’t move it. Try again.' : null}
      onPick={(to) =>
        move.mutate({
          to,
          said: `Moved to ${projects.find((p) => p.id === to)?.name ?? 'the project'}`,
        })
      }
      onPickParent={({ project, parent }) =>
        move.mutate({
          to: project.id,
          under: parent.id,
          said: `Moved to ${project.name} › ${parent.title}`,
        })
      }
      onClose={onClose}
    />
  )
}
