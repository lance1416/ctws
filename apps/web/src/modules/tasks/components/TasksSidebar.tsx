import type { ProjectResponse } from '@ctws/contracts'
import { Link, useMatch, useSearchParams } from 'react-router-dom'
import { OneLine } from '../../../platform/ui/OneLine'
import { SidebarWaiting } from '../../../platform/ui/SidebarWaiting'
import { FilteredEmpty, matches, SidebarFilter, useSidebarFilter } from '../../../shell/layout'
import { ProjectSquare, useProjects } from '../../../shell/projects'
import { TASKS_ID } from '../logic/id'
import { openTasksOf } from '../logic/openTasks'

const ROW =
  'mx-1.5 flex h-7.5 shrink-0 items-center gap-2 rounded-control px-2 text-ui text-ink hover:bg-hover aria-[current]:bg-select aria-[current]:font-medium'

/** The Tasks sidebar's list: the Inbox and the projects, each narrowing the page to its tasks. */
export function TasksSidebar() {
  const read = useProjects()
  const projects = read.data ?? []
  const [params] = useSearchParams()
  const onPage = useMatch(`/${TASKS_ID}`)
  const picked = onPage && params.get('project')
  const { typed, setTyped, isOffered } = useSidebarFilter({ ofPage: false })
  const shown = projects.filter((p) => matches(p.name, typed))
  const row = (p: ProjectResponse) => {
    const open = openTasksOf(p)
    const isPicked = p.id === picked
    return (
      <Link
        key={p.id}
        // Pressed again, all the tasks are back.
        to={isPicked ? `/${TASKS_ID}` : `/${TASKS_ID}?project=${p.id}`}
        aria-current={isPicked || undefined}
        className={ROW}
      >
        <ProjectSquare project={p} />
        <OneLine className="flex-1">{p.name}</OneLine>
        {open > 0 && (
          <span data-count className="text-meta font-normal text-muted tabular-nums">
            {open}
          </span>
        )}
      </Link>
    )
  }
  return (
    <>
      {isOffered(projects.length) && (
        <SidebarFilter what="projects" words="Filter projects" value={typed} onChange={setTyped} />
      )}
      <nav
        aria-label="Tasks by project"
        className="flex min-h-0 flex-1 flex-col gap-px overflow-y-auto pb-2"
      >
        {read.isPending && <SidebarWaiting />}
        {shown.filter((p) => p.isInbox).map(row)}
        {shown.filter((p) => !p.isInbox).map(row)}
        {typed.trim() !== '' && shown.length === 0 && (
          <FilteredEmpty typed={typed} onClear={() => setTyped('')} />
        )}
      </nav>
    </>
  )
}
