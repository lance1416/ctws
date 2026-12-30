import { idFrom, type LinkCandidate, taskId } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { OneLine } from '../../../platform/ui/OneLine'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { StatusMark } from '../../../platform/ui/StatusMark'
import { taskQuery } from '../api'

/** A task listed among things of every kind: its status, in the first column. */
export function TaskMark({ thing }: { thing: LinkCandidate }) {
  return thing.type === 'task' ? <StatusMark status={thing.status} /> : null
}

/**
 * Where a task sits: its project's square and the task it is under, or the project's name when it
 * is under nothing.
 */
export function TaskFact({ thing }: { thing: LinkCandidate }) {
  const projects = useEveryProject()
  if (thing.type !== 'task') return null
  const project = projects.data?.find((p) => p.id === thing.projectId)
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      {project && (
        <span data-project-square={project.id} className="contents">
          <ProjectSquare project={project} />
        </span>
      )}
      <OneLine>{thing.parentTitle ?? thing.projectName}</OneLine>
    </span>
  )
}

/** The tag on a line that became a task: "Task" while the two are called the same, else its name now. */
export function TaskTagName({ id, name, line }: { id: string; name: string; line: string }) {
  const title = useQuery(taskQuery(idFrom(taskId, id))).data?.title ?? name
  if (title !== line)
    return (
      <span title={title} className="truncate">
        {title}
      </span>
    )
  return (
    <span title={title}>
      <span aria-hidden="true">Task</span>
      <span className="sr-only">Task: {title}</span>
    </span>
  )
}
