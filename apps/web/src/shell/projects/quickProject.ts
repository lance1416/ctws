import { idFrom, projectId } from '@ctws/contracts'
import { initialsOf } from '@ctws/core'
import type { MakeOnce } from '../../platform/forms/saves'
import { createProject, updateProject } from './api'

/** A project with no more than its name, as New project makes it when nothing else is chosen. */
export async function quickProject(name: string, make: MakeOnce) {
  const body = { name, initials: initialsOf(name) }
  const made = await make(
    'project',
    (id) => createProject({ id: idFrom(projectId, id), ...body }),
    (there) => updateProject(there.id, body),
  )
  return { id: made.id, title: made.name }
}
