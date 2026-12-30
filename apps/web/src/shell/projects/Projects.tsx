import type { ProjectResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { isUnread } from '../../platform/http/gone'
import { ArchiveIcon } from '../../platform/ui/icons'
import { Waiting } from '../../platform/ui/Waiting'
import { MORE_PATH } from '../layout/BottomBar'
import { matches } from '../layout/SidebarFilter'
import {
  AreaPage,
  countWords,
  FilterChip,
  noneWords,
  NoneFound,
  resultWords,
  SortMenu,
  useAddress,
  useListText,
} from '../lists'
import { useRegistry } from '../registry'
import { ModuleEmpty } from '../layout/ModuleEmpty'
import { archivedProjectsQuery, useProjects } from './api'
import { ProjectSquare } from './ProjectSquare'

const CARD = 'flex min-w-0 flex-col gap-3 rounded-container border border-line bg-panel p-3.5'

/** Without a module to order them, the server's order. */
const useServerOrder = () => () => 0

const SORTS = [
  { id: 'moved', label: 'Last moved' },
  { id: 'name', label: 'Name' },
] as const
const byName = (a: ProjectResponse, b: ProjectResponse) => a.name.localeCompare(b.name, 'en')

const WORDS = ['project', 'projects'] as const
const ARCHIVED = ['archived project', 'archived projects'] as const

/**
 * The projects overview: which projects moved and which went quiet, a card each in the order the
 * module that knows says, then the inbox. The archived ones are a filter with their number.
 */
export function Projects() {
  const projects = useProjects()
  const shelf = useQuery(archivedProjectsQuery())
  const { projectCard: Card } = useRegistry()
  const order = (Card?.useOrder ?? useServerOrder)()
  const [params, change] = useAddress()
  const text = useListText()
  const archived = params.get('archived') === '1'
  const sort = SORTS.find((s) => s.id === params.get('sort'))?.id ?? 'moved'

  const live = projects.data ?? []
  const inbox = archived
    ? undefined
    : live.find((p) => p.isInbox && (text.text === '' || matches('Inbox', text.text)))
  const allInbox = live.find((p) => p.isInbox)
  const others = live.filter((p) => !p.isInbox)
  const of = archived ? shelf : projects
  const all = archived ? (shelf.data ?? []) : others
  // A stable sort: projects the order cannot tell apart keep the server's order.
  const shown = all.filter((p) => matches(p.name, text.text)).sort(sort === 'name' ? byName : order)
  const clear = () => change({ q: null, archived: null })

  // With none ever made there is nothing to look through; the inbox is here all the same.
  if (projects.data && shelf.data?.length === 0 && others.length === 0)
    return (
      <div className="flex flex-col gap-3">
        <ModuleEmpty kind="project" to="/projects/new" />
        {allInbox && (
          <ul aria-label="Projects" data-area-list className="grid max-w-md">
            <InboxCard inbox={allInbox} />
          </ul>
        )}
      </div>
    )

  return (
    <AreaPage
      title="Projects"
      total={projects.data && others.length}
      words={WORDS}
      back={{ to: MORE_PATH, label: 'More' }}
      action={{ label: 'New project', to: '/projects/new' }}
      search={{ label: 'Find a project', ...text }}
      filters={
        <FilterChip
          icon={ArchiveIcon}
          count={shelf.data?.length}
          on={archived}
          onToggle={() => change({ archived: archived ? null : '1' })}
        >
          Archived
        </FilterChip>
      }
      sort={
        <SortMenu
          current={sort}
          choices={SORTS}
          onPick={(id) => change({ sort: id === 'moved' ? null : id })}
        />
      }
      narrowed={
        archived || text.text !== ''
          ? {
              shown: of.data && shown.length,
              ...(archived && {
                says:
                  text.text === ''
                    ? countWords(all.length, ...ARCHIVED)
                    : resultWords(shown.length, all.length, ...ARCHIVED),
              }),
              onClear: clear,
            }
          : null
      }
    >
      {isUnread(of) && (
        <p role="alert" className="text-ui text-stop-t">
          Couldn’t load projects
        </p>
      )}
      {!of.data && !isUnread(of) && <Waiting />}
      {of.data && shown.length === 0 && !inbox && (archived || text.text !== '') ? (
        <NoneFound onClear={clear}>
          {text.text === ''
            ? 'No archived projects.'
            : noneWords(archived ? ARCHIVED[0] : WORDS[0], text.text, false)}
        </NoneFound>
      ) : (
        <ul
          aria-label="Projects"
          data-area-list
          className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-3"
        >
          {shown.map((p) => (
            <ProjectCard key={p.id} project={p} />
          ))}
          {inbox && <InboxCard inbox={inbox} />}
        </ul>
      )}
    </AreaPage>
  )
}

/** One project: its square and name, when it last moved, and what its module says of it. */
function ProjectCard({ project }: { project: ProjectResponse }) {
  const { projectCard: Card } = useRegistry()
  return (
    <li data-project-card={project.id} className={`relative ${CARD} hover:border-line-strong`}>
      <div className="flex min-w-0 items-center gap-2.5">
        <ProjectSquare project={project} size={28} />
        <Link
          to={`/projects/${project.id}`}
          className="min-w-0 flex-1 truncate text-ui font-medium text-ink after:absolute after:inset-0 after:content-['']"
        >
          {project.name}
        </Link>
        {Card && <Card.Moved project={project} />}
      </div>
      {Card && <Card.Facts project={project} />}
    </li>
  )
}

/**
 * The inbox, a card of its own: how much waits to be given a project, and the way there.
 * Empty, it is one line.
 */
function InboxCard({ inbox }: { inbox: ProjectResponse }) {
  const { projectCount } = useRegistry()
  const waiting = projectCount?.(inbox) ?? 0
  const name = (
    <Link to={`/projects/${inbox.id}`} className="after:absolute after:inset-0 after:content-['']">
      Inbox
    </Link>
  )
  if (waiting === 0)
    return (
      <li data-project-card={inbox.id} className={`relative ${CARD} self-start`}>
        <div className="flex items-center gap-2.5">
          <ProjectSquare project={inbox} size={28} />
          <span className="text-ui text-muted">{name} is empty</span>
        </div>
      </li>
    )
  return (
    <li data-project-card={inbox.id} className={`relative ${CARD} hover:border-line-strong`}>
      <div className="flex min-w-0 items-center gap-2.5">
        <ProjectSquare project={inbox} size={28} />
        <span className="flex-1 text-ui font-medium text-ink">{name}</span>
        <span className="shrink-0 text-meta text-muted tabular-nums">{waiting} to sort</span>
      </div>
      <p className="text-ui text-muted">Captured lines that have not been given a project yet.</p>
      {/* Above the card's own link, which covers the rest of it. */}
      <Link
        to={`/projects/${inbox.id}`}
        className="relative inline-flex h-6.5 items-center self-start rounded-control border border-line-strong bg-panel px-2.25 text-meta font-medium text-ink hover:bg-hover max-lg:tap"
      >
        Sort the inbox
      </Link>
    </li>
  )
}
