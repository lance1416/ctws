import {
  api,
  type DeletedResponse,
  type CreateProjectBody,
  type ProjectId,
  type ProjectResponse,
  type PutStagesBody,
  type StagesResponse,
  type UpdateProjectBody,
} from '@ctws/contracts'
import { queryOptions, useQuery, type UseQueryResult } from '@tanstack/react-query'
import { isUnread } from '../../platform/http/gone'
import { call, type CallOptions, everyPage } from '../../platform/http/api'
import { asReplaced, keepingReplaced } from '../../platform/http/replaced'

/** Live or archived projects, with the counts the server's modules add to each. */
async function listProjects(archived: boolean, signal: AbortSignal): Promise<ProjectResponse[]> {
  const pages = await everyPage(
    (cursor) =>
      call(
        api.projects.list,
        { query: { ...(archived ? { archived: 'true' } : {}), cursor } },
        { signal },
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

export const projectsQuery = () =>
  queryOptions({ queryKey: projectKeys.all, queryFn: ({ signal }) => listProjects(false, signal) })
/** The archived projects: the server leaves them out of the list above unless asked. */
export const archivedProjectsQuery = () =>
  queryOptions({
    queryKey: projectKeys.archived,
    queryFn: ({ signal }) => listProjects(true, signal),
  })

export const useProjects = (): UseQueryResult<ProjectResponse[]> => useQuery(projectsQuery())

/**
 * Live and archived together: an archived project still has its page and its colour. A shelf that
 * failed to load leaves the live ones; `isSuccess` waits for both, as only then is a project that
 * is in neither known to be gone.
 */
export function useEveryProject(): {
  data: ProjectResponse[] | undefined
  isSuccess: boolean
  /** A shelf could not be read, so that a project in neither may still be. */
  unread: boolean
  retry: () => void
} {
  const live = useProjects()
  const shelf = useQuery(archivedProjectsQuery())
  return {
    data: live.data ? [...live.data, ...(shelf.data ?? [])] : undefined,
    isSuccess: live.isSuccess && shelf.isSuccess,
    unread: isUnread(live) || isUnread(shelf),
    retry: () => void Promise.all([live.refetch(), shelf.refetch()]),
  }
}

export function createProject(body: CreateProjectBody): Promise<ProjectResponse> {
  return call(api.projects.create, { body })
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
  const thing = `project:${id}`
  const send = (sent: UpdateProjectBody) =>
    call(api.projects.update, { params: { id }, body: sent }, how)
  return body.ifStill
    ? send(asReplaced(thing, body))
    : keepingReplaced(thing, body, () => send(body))
}

/**
 * A project's stages as a whole list: the order given is the order, one without an id
 * is new, one left out is removed. Answers the list as it now is.
 */
export function putStages(id: ProjectId, body: PutStagesBody): Promise<StagesResponse> {
  return call(api.projects.putStages, { params: { id }, body })
}
