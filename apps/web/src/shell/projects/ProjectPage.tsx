import { idFrom, projectId, type ProjectId, type ProjectResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { type RefObject, useEffect, useRef, useState } from 'react'
import { Navigate, useParams, useSearchParams } from 'react-router-dom'
import { space } from '../../platform/http/space'
import { useDocumentKeys } from '../../platform/keyboard/keyTable'
import { BlockFailed } from '../../platform/ui/Block'
import { type IconComponent, OpenLinkIcon, TreeIcon } from '../../platform/ui/icons'
import { InOrder } from '../../platform/ui/InOrder'
import { usePhone } from '../../platform/ui/phone'
import { useViewParam } from '../../platform/ui/ViewTabs'
import { PageHeadWaiting } from '../../platform/ui/PageHeadWaiting'
import { useActions } from '../actions'
import { useMe } from '../auth'
import { Connections } from '../connections'
import { connectionsQuery } from '../connections/api'
import { DeletedNotice } from '../detail/DeletedNotice'
import type { Crumbs } from '../layout/page'
import { useSubjectOf } from '../layout/subject'
import { useRegistry } from '../registry'
import { WebLinksBlock } from '../webLinks'
import { followable, pinnedOf, webLinkName, webLinksQuery } from '../webLinks/api'
import { useGoOut } from '../webLinks/away'
import { useForgetWhenGone, useRecordRecent } from '../search/recent'
import { MentionedWithoutAt } from '../unlinked'
import { useEveryProject } from './api'
import { digitHandlers, PROJECT_KEYS } from './keys'
import { PROJECT_MAIN, ProjectHead } from './ProjectHead'
import { viewOf } from './viewOf'

/** The project the address names, live or archived: an archived project still has its page. */
function useOpenProject() {
  const { id: idParam } = useParams()
  const id = idParam === undefined ? undefined : idFrom(projectId, idParam)
  const projects = useEveryProject()
  const project = projects.data?.find((p) => p.id === id)
  return { id, project, gone: projects.isSuccess && !project }
}

/** The project page's path: its name once known, or that there is no such project. */
export function useProjectCrumbs(): Crumbs {
  const { project, gone } = useOpenProject()
  const name = project?.name ?? (gone ? 'Not found' : null)
  return name ? [{ label: 'Projects', to: '/projects' }, { label: name }] : []
}

/**
 * A project's page: what it is, its tasks, then everything connected to it. A project is worked in,
 * so its name opens this page wherever it is said, never a panel.
 */
export function ProjectPage() {
  const { id, project, gone } = useOpenProject()
  useForgetWhenGone('project', id ?? null, gone)
  useSubjectOf(id && project ? { type: 'project', id, title: project.name } : null)
  useRecordRecent(
    id && project
      ? { type: 'project', id, title: project.name, to: `/projects/${id}`, kind: 'Project' }
      : null,
  )

  if (!id) return null
  // An old address to a deleted project: the main area is what happened to it.
  if (gone) return <DeletedNotice type="project" id={id} />
  // Keyed by the project: what was half-done on one (a rename, a delete question) does not carry
  // over to the next, which the router draws in the same element.
  return <OpenProject key={id} id={id} />
}

/** `/projects/:id/edit`, where there was a form once: it is changed on its page. */
export function EditProject() {
  const { id } = useParams()
  const [params] = useSearchParams()
  return <Navigate to={`/projects/${id}${viewOf(params)}`} replace />
}

function OpenProject({ id }: { id: ProjectId }) {
  const phone = usePhone()
  const main = useRegistry().projectMain
  const views = main?.views ?? []
  const [asked, pickView] = useViewParam(views)
  const projects = useEveryProject()
  const project = projects.data?.find((p) => p.id === id)
  // The inbox is a list to empty: its tree, whatever the address asks. A phone has the tree alone.
  const oneView = phone || project?.isInbox === true
  const view = oneView ? (main?.views[0].id ?? asked) : asked
  useProjectActions({
    id,
    name: project?.name ?? '',
    next: oneView ? undefined : views[(views.findIndex((v) => v.id === view) + 1) % views.length],
    view,
    pickView,
  })
  // A wide view (the board) is the whole page, what is connected left to the tree: under a board
  // the page would scroll and its columns too, two scrolls at once.
  const wide = views.find((v) => v.id === view)?.wide === true
  const connected = useRef<HTMLDivElement>(null)
  const [going, setGoing] = useState(false)
  useEffect(() => {
    if (!going || !connected.current) return
    setGoing(false)
    connected.current.scrollIntoView({ block: 'start' })
    connected.current.querySelector('h2')?.focus({ preventScroll: true })
  }, [going, wide])
  const PhoneMain = phone ? main?.Phone : undefined

  if (!project)
    return projects.unread ? (
      <BlockFailed what="project" onRetry={projects.retry} />
    ) : (
      <PageHeadWaiting />
    )
  return (
    <InOrder className="@container/project flex min-w-0 flex-1 flex-col gap-4">
      <ProjectHead
        project={project}
        seenAs={oneView || views.length < 2 ? undefined : { views, view, onView: pickView }}
        onConnections={() => {
          if (wide && main) pickView(main.views[0].id)
          setGoing(true)
        }}
      />
      {main && (
        // Named for a screen reader; on screen the tree's own column names head it.
        <section
          id={PROJECT_MAIN}
          aria-labelledby="project-main"
          data-panel={main.moduleLabel}
          className="min-w-0"
        >
          <h2 id="project-main" className="sr-only">
            {main.moduleLabel}
          </h2>
          {PhoneMain ? <PhoneMain projectId={id} /> : <main.Component projectId={id} view={view} />}
        </section>
      )}
      {!wide && <Under project={project} connected={connected} />}
    </InOrder>
  )
}

/**
 * Under a project's tasks: its web links, and everything connected to it. The inbox asks for
 * nothing to be connected: it has the two only with something in them.
 */
function Under({
  project,
  connected,
}: {
  project: ProjectResponse
  connected: RefObject<HTMLDivElement | null>
}) {
  const phone = usePhone()
  const thing = { type: 'project' as const, id: project.id, title: project.name }
  const all = useQuery(connectionsQuery(thing))
  const pages = useQuery(webLinksQuery(thing))
  const connections = (!project.isInbox || (all.data?.total ?? 0) > 0) && (
    // Clear of the line of the head that stays.
    <div ref={connected} className="scroll-mt-20">
      <Connections of={thing} />
    </div>
  )
  // All links of a team's Inbox are for the whole team, and among its pinned links as they are.
  const team = useMe().data?.teams.find((t) => t.id === space.team)
  const ofTeam = project.isInbox ? team : undefined
  const webLinks = (!project.isInbox || (pages.data?.length ?? 0) > 0) && (
    <WebLinksBlock
      owner={{ type: 'project', id: project.id }}
      title={ofTeam?.name ?? project.name}
      projectId={ofTeam ? null : project.id}
      pinnable={!(project.isInbox && space.team)}
    />
  )
  const unlinked = <MentionedWithoutAt of={thing} />
  if (phone)
    return (
      <InOrder className="flex flex-col gap-4">
        {connections}
        {webLinks}
        {unlinked}
      </InOrder>
    )
  return (
    <div
      className={`grid grid-cols-[minmax(0,1fr)] items-start gap-4 ${webLinks ? '@min-[640px]/project:grid-cols-[17.5rem_minmax(0,1fr)] xl:@min-[640px]/project:grid-cols-[20rem_minmax(0,1fr)]' : ''}`}
    >
      {webLinks}
      <InOrder className="flex min-w-0 flex-col gap-4">
        {connections}
        {unlinked}
      </InOrder>
    </div>
  )
}

/** The page's keys, and its rows in Ctrl K: its other view, and each pinned web link by its digit. */
function useProjectActions({
  id,
  name,
  next,
  view,
  pickView,
}: {
  id: ProjectId
  name: string
  next: { id: string; label: string; icon?: IconComponent } | undefined
  view: string
  pickView: (id: string) => void
}) {
  const goOut = useGoOut()
  const pinned = pinnedOf(useQuery(webLinksQuery({ type: 'project', id })).data ?? [])
  const switchView = () => {
    if (next) pickView(next.id)
  }
  const openPinned = (digit: number) => {
    const r = pinned.find((p) => p.pinnedRank === digit)
    const url = followable(r?.url ?? '')
    if (!r || !url) return
    goOut({
      url,
      name: webLinkName(r),
      from: { type: 'project', id, title: name, projectId: id },
    })
    window.open(url, '_blank', 'noopener,noreferrer')
  }
  useDocumentKeys(PROJECT_KEYS, { switchView, ...digitHandlers(openPinned) })
  useActions(() => ({
    at: 'page',
    title: 'On this project',
    actions: [
      ...(next && next.id !== view
        ? [
            {
              id: 'project.view',
              label: `Switch to ${next.label.toLocaleLowerCase()}`,
              icon: next.icon ?? TreeIcon,
              on: name || 'This project',
              keys: 'B',
              run: switchView,
            },
          ]
        : []),
      ...pinned.flatMap((r) => {
        const digit = r.pinnedRank
        return digit !== null && digit <= 9 && followable(r.url)
          ? [
              {
                id: `webLink.open:${r.id}`,
                label: `Open ${webLinkName(r)}`,
                icon: OpenLinkIcon,
                on: 'Pinned here',
                keys: String(digit),
                run: () => openPinned(digit),
              },
            ]
          : []
      }),
    ],
  }))
}
