import type { ProjectResponse, WorkspaceId } from '@ctws/contracts'
import { ApiError } from '../../platform/http/api'
import type { CaptureTarget } from '../contract'
import { inboxOf } from '../projects/api'
import { useRefresh } from '../registry'
import { useWriteIn, workspaceOf } from '../teams/SavedIn'
import { addWebLink, pinOnProject, webLinkKeys } from '../webLinks/api'
import { typedUrl } from '../webLinks/WebLinkForm'
import { KINDS } from './kinds'

/**
 * A link captured in a team: on its Inbox it is for everybody, among the pinned links; a project
 * picked pins it at its first free digit. One that is there already stays the one it is.
 */
export function usePinCapture(
  team: WorkspaceId | null,
  projects: ProjectResponse[] | undefined,
): CaptureTarget | null {
  const refresh = useRefresh()
  const writeIn = useWriteIn()
  const inbox = projects && inboxOf(projects)
  if (!inbox) return null
  return {
    name: KINDS.link.place,
    to: '/',
    submit: async (line, { projectId }) => {
      const webLink = { url: typedUrl(line)!, name: null }
      const how = workspaceOf(team)
      const on = projectId && projectId !== inbox.id ? projectId : null
      await writeIn(async () => {
        if (!on) return addWebLink({ type: 'project', id: inbox.id }, webLink, how)
        const made = await pinOnProject(on, webLink, how)
        if (!made) throw new ApiError(409, 'Nine are pinned on that project, one for each digit.')
      })
      // Not awaited: the box is free for the next line once the server has this one.
      void refresh(['project'], [webLinkKeys.all])
      return on ? `/projects/${on}` : '/'
    },
  }
}
