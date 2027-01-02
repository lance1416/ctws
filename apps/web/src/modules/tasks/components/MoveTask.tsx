import type { ProjectId, TaskId, TaskResponse } from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useUndo } from '../../../platform/ui/undo'
import { MoveToProject, useProjects } from '../../../shell/projects'
import { patchTask, type ProjectTasks, projectTasksQuery, taskKeys } from '../api'
import { useUndoOfOne } from '../hooks/useLeftAsIs'
import { useTakeBack } from '../hooks/useTakeBack'
import { placeOf, stagesLost, stagesUnder } from '../logic/tree/applyMove'

/**
 * Move to…: another project, or a parent there, with the way back to where it was. The Inbox is
 * offered to what is not in it.
 */
export function MoveTask({
  task,
  height,
  onClose,
  onMoved,
}: {
  task: TaskResponse
  /** How many levels it takes with what is under it. */
  height: number
  onClose: () => void
  onMoved?: () => void
}) {
  const qc = useQueryClient()
  const projects = useProjects().data ?? []
  const inInbox = projects.find((p) => p.id === task.projectId)?.isInbox === true
  const say = useUndo()
  const takeBack = useTakeBack()
  const undoOfOne = useUndoOfOne()
  const move = useMutation({
    mutationFn: ({ to, under }: { to: ProjectId; said: string; under?: TaskId }) =>
      patchTask(task.id, { projectId: to, parentId: under ?? null }),
    meta: { changes: ['task'], awaits: [taskKeys.all], ownsError: true },
    onMutate: ({ to, under }) => {
      const list = qc.getQueryData<ProjectTasks>(projectTasksQuery(task.projectId).queryKey)
      const place = list && placeOf(list.tasks, task.id, task.projectId)
      if (!place) return null
      const stageId = to === task.projectId ? task.stageId : null
      return {
        move: { id: task.id, to: place, left: { projectId: to, parentId: under ?? null, stageId } },
        stages: to === task.projectId ? [] : stagesUnder(list.tasks, task.id),
      }
    },
    onSuccess: (moved, { said }, back) => {
      onClose()
      onMoved?.()
      if (!back) return
      const steps = [back.move, ...stagesLost(moved, back.stages)]
      say.offer({ said, undo: () => undoOfOne(task, takeBack(steps)) })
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
