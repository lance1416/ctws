import {
  api,
  type DeletedResponse,
  type CreateProjectBody,
  type ProjectId,
  type ProjectResponse,
  type PutStagesBody,
  type StagesResponse,
  type UpdateProjectBody,
  type WorkspaceId,
} from '@ctws/contracts'
import { queryOptions, useQuery, type UseQueryResult } from '@tanstack/react-query'
import { isUnread } from '../../platform/http/gone'
import { call, type CallOptions, everyPage } from '../../platform/http/api'
import { useFormSpace } from '../../platform/http/formSpace'
import { keyIn } from '../../platform/http/space'

/** Live or archived projects, with the counts the server's modules add to each. */
async function listProjects(
  archived: boolean,
  signal: AbortSignal,
  team: WorkspaceId | null,
): Promise<ProjectResponse[]> {
  const pages = await everyPage(
    (cursor) =>
      call(
        api.projects.list,
        { query: { ...(archived ? { archived: 'true' } : {}), cursor } },
        { signal, workspace: team ?? undefined },
      ),
    signal,
  )
  return pages.flatMap((p) => p.projects)
}

/**
 * The shell's project keys. The live list's key is the prefix of every other, so `all` reaches the
 * archived shelf too.
 */
export const projectKeys = {
  all: ['projects'] as const,
  archived: ['projects', 'archived'] as const,
  lines: (week: string) => ['projects', 'lines', week] as const,
}

/** Those of the page's workspace, or of `team`. */
export const projectsQuery = (team: WorkspaceId | null = null) =>
  queryOptions({
    queryKey: keyIn(team, projectKeys.all),
    queryFn: ({ signal }) => listProjects(false, signal, team),
  })
/** The archived projects: the server leaves them out of the list above unless asked. */
export const archivedProjectsQuery = (team: WorkspaceId | null = null) =>
  queryOptions({
    queryKey: keyIn(team, projectKeys.archived),
    queryFn: ({ signal }) => listProjects(true, signal, team),
  })

/** Of `team`, or, in a form, of where it goes to. */
export function useProjects(team?: WorkspaceId | null): UseQueryResult<ProjectResponse[]> {
  const here = useFormSpace()
  return useQuery(projectsQuery(team === undefined ? here : team))
}

/**
 * Live and archived together: an archived project still has its page and its colour. A shelf that
 * failed to load leaves the live ones; `isSuccess` waits for both, as only then is a project that
 * is in neither known to be gone.
 */
export function useEveryProject(team?: WorkspaceId | null): {
  data: ProjectResponse[] | undefined
  isSuccess: boolean
  /** A shelf could not be read, so that a project in neither may still be. */
  unread: boolean
  retry: () => void
} {
  const here = useFormSpace()
  const of = team === undefined ? here : team
  const live = useProjects(of)
  const shelf = useQuery(archivedProjectsQuery(of))
  return {
    data: live.data ? [...live.data, ...(shelf.data ?? [])] : undefined,
    isSuccess: live.isSuccess && shelf.isSuccess,
    unread: isUnread(live) || isUnread(shelf),
    retry: () => void Promise.all([live.refetch(), shelf.refetch()]),
  }
}

export function createProject(
  body: CreateProjectBody,
  how: CallOptions = {},
): Promise<ProjectResponse> {
  return call(api.projects.create, { body }, how)
}

/** A project as it is now. */
export const readProject = (id: ProjectId): Promise<ProjectResponse> =>
  call(api.projects.get, { params: { id } })

export function deleteProject(id: ProjectId): Promise<DeletedResponse> {
  return call(api.projects.remove, { params: { id } })
}

/** Each project's line for one week, by its Monday, under the project's id. */
export const projectLinesQuery = (week: string) =>
  queryOptions({
    queryKey: projectKeys.lines(week),
    queryFn: async ({ signal }) => {
      const { lines } = await call(api.projects.lines, { query: { week } }, { signal })
      return Object.fromEntries(lines.map((l) => [l.projectId, l.line])) as Partial<
        Record<ProjectId, string>
      >
    },
  })

/** Says in a line how a project goes in a week; null takes it away. */
export const setProjectLine = (
  id: ProjectId,
  week: string,
  line: string | null,
  how: CallOptions,
): Promise<ProjectResponse> =>
  call(api.projects.setLine, { params: { id, week }, body: { line } }, how)

/** The quick-capture destination, found by the `isInbox` flag: the user may rename it. */
export function inboxOf(projects: ProjectResponse[]): ProjectResponse | undefined {
  return projects.find((p) => p.isInbox)
}

/** Changes what is given of a project, archiving it and back too; the inbox is never archived. */
export function updateProject(
  id: ProjectId,
  body: UpdateProjectBody,
  how: CallOptions = {},
): Promise<ProjectResponse> {
  return call(api.projects.update, { params: { id }, body }, how)
}

/**
 * A project's stages as a whole list: the order given is the order, one without an id
 * is new, one left out is removed. Answers the list as it now is.
 */
export function putStages(id: ProjectId, body: PutStagesBody): Promise<StagesResponse> {
  return call(api.projects.putStages, { params: { id }, body })
}
