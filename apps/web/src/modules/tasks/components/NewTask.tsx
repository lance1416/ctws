import { idFrom, projectId as projectIdOf, type ObjectType, type ProjectId } from '@ctws/contracts'
import { inboxOf, useProjects } from '../../../shell/projects'
import { CreateTaskDialog } from './CreateTaskDialog'

/**
 * `N T` from anywhere: a task in the project the page is on, else in the inbox. Made from a
 * person's page, it is related to them; from a day on the calendar, it is planned for that day.
 */
export function NewTask({
  projectId,
  about,
  onClose,
  day,
  name,
  onMade,
}: {
  projectId: ProjectId | null
  about: { type: ObjectType; id: string } | null
  onClose: () => void
  day: string | null
  name: string | null
  onMade: (id: string) => void
}) {
  const projects = useProjects()
  const of = about?.type === 'project' ? idFrom(projectIdOf, about.id) : null
  const into = of ?? projectId ?? (projects.data ? inboxOf(projects.data)?.id : undefined)
  if (!into) return null
  return (
    <CreateTaskDialog
      projectId={into}
      relatedTo={about && about.type !== 'project' ? { type: about.type, id: about.id } : null}
      scheduledOn={day}
      name={name}
      onMade={onMade}
      onClose={onClose}
    />
  )
}
