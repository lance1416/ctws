import type { ProjectId, ProjectResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useContext, useEffect, useRef, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { space } from '../../../platform/http/space'
import { BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import {
  ByStatusIcon,
  CollapseIcon,
  ExpandIcon,
  FlagIcon,
  KIND_ICON,
  LockIcon,
  NoDateIcon,
  PLACE_ICON,
  RemindIcon,
} from '../../../platform/ui/icons'
import { LAYER } from '../../../platform/ui/layers'
import { usePhone } from '../../../platform/ui/phone'
import { STATUS_LABEL, StatusMark } from '../../../platform/ui/StatusMark'
import { useAccountToday, useMe, useTimeZone } from '../../../shell/auth'
import { NewContext } from '../../../shell/creates'
import { KIND_TAB, ModuleEmpty, MORE_PATH } from '../../../shell/layout'
import {
  AreaPage,
  FilterChip,
  FilterChoices,
  FilterPop,
  ListTable,
  MoreRows,
  noneWords,
  NoneFound,
  SortMenu,
  useAddress,
  useListText,
} from '../../../shell/lists'
import { ProjectSquare, useProjects } from '../../../shell/projects'
import { useRegistry } from '../../../shell/registry'
import { allTasksQuery, projectTasksQuery } from '../api'
import { FoundTasks } from '../components/FoundTasks'
import { PersonFilters } from '../components/PersonFilters'
import { PhoneProjectTree } from '../components/PhoneProjectTree'
import { MORE_ROOM, TREE_BOX } from '../components/TaskRowParts'
import { TaskTree, TreeHead } from '../components/TaskTree'
import { useTaskParam } from '../components/tree/useTreeParams'
import {
  filterCounts,
  isFiltered,
  isTrees,
  listedOf,
  narrowed,
  OPEN_STATUSES,
  openTasksIn,
  sortOf,
  sortsOf,
  type Listed,
  type OpenTask,
} from '../logic/allTasks'
import { openTasksOf } from '../logic/openTasks'
import { loadFoldedProjects, saveFoldedProjects } from '../logic/tree/collapse'

const CLEARED = {
  q: null,
  person: null,
  due: null,
  waiting: null,
  reminder: null,
  status: null,
  project: null,
}

/** How many rows a flat list draws at a time. */
const AT_A_TIME = 200

/**
 * All tasks: every project's tree, one after another, as its own page has it. A search or a filter
 * takes the tasks out of their trees, by the day they are due.
 */
export function AllTasks() {
  const [params, change] = useAddress()
  const text = useListText()
  const asked = listedOf(params)
  // A workspace of one's own has no members to ask for.
  const listed = space.team ? asked : { ...asked, person: null }
  const me = useMe().data?.id ?? null
  const today = useAccountToday()
  const timeZone = useTimeZone()
  const phone = usePhone()
  const all = useQuery(allTasksQuery())
  const projects = useProjects()
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'task')

  const data = all.data
  // The Inbox first, as beside them.
  const inOrder = [...(projects.data ?? [])].sort((a, b) => Number(b.isInbox) - Number(a.isInbox))
  const held = new Map(data?.projects.map((p) => [p.projectId, p]))
  const open = data
    ? openTasksIn(
        data,
        inOrder.map((p) => p.id),
        timeZone,
      )
    : []
  // A project with nothing in it has nothing to list.
  const shown = inOrder.filter(
    (p) =>
      (listed.project === null || p.id === listed.project) &&
      (openTasksOf(p) > 0 || (held.get(p.id)?.done ?? 0) + (held.get(p.id)?.cancelled ?? 0) > 0),
  )
  const ready = data !== undefined && projects.data !== undefined
  if (ready && listed.project === null && shown.length === 0 && open.length === 0)
    return <ModuleEmpty kind="task" onNew={() => creator && openNew(creator)} />

  const counts = data && filterCounts(open, data, today)
  const filtered = isFiltered(listed)
  const trees = isTrees(listed, text.text)
  const found = data && !trees ? narrowed(open, data, listed, text.text, today, me) : []
  const narrowedBy = JSON.stringify([listed, text.text])
  const foundIn = (p: ProjectResponse) => found.filter((t) => t.task.projectId === p.id)
  const inProject = open.filter((t) => t.task.projectId === listed.project && !t.isParent)
  const count = trees ? inProject.length : found.length
  const clear = () => change(CLEARED)
  const sort = sortOf(listed, text.text)
  return (
    <AreaPage
      title="Tasks"
      total={data?.total}
      words={['task', 'tasks']}
      {...(KIND_TAB !== 'tasks' && { back: { to: MORE_PATH, label: 'More' } })}
      action={creator && { label: 'New task', onPress: () => openNew(creator) }}
      search={{ label: 'Find a task', ...text }}
      filters={<Filters listed={listed} counts={counts} projects={inOrder} change={change} />}
      sort={
        <SortMenu
          current={sort}
          choices={sortsOf(listed)}
          onPick={(id) =>
            change({ sort: id === sortOf({ ...listed, picked: null }, text.text) ? null : id })
          }
        />
      }
      narrowed={
        filtered || text.text !== '' ? { shown: ready ? count : undefined, onClear: clear } : null
      }
    >
      <ListTable label="Tasks">
        {isUnread(all) || isUnread(projects) ? (
          <BlockFailed
            what="tasks"
            onRetry={() => {
              void all.refetch()
              void projects.refetch()
            }}
          />
        ) : !ready ? (
          <SkeletonRows />
        ) : count === 0 && (filtered || text.text !== '') ? (
          <NoneFound onClear={clear}>{noneWords('task', text.text, filtered)}</NoneFound>
        ) : (
          <div className={TREE_BOX}>
            {!phone && <TreeHead name="Task" room={MORE_ROOM} reminded={listed.reminder} />}
            {trees ? (
              <Trees projects={shown} open={open} phone={phone} />
            ) : sort === 'project' ? (
              <Groups
                projects={shown.filter((p) => foundIn(p).length > 0)}
                countOf={(p) => foundIn(p).length}
              >
                {(p) => (
                  <FoundTasks
                    tasks={foundIn(p)}
                    from={data}
                    phone={phone}
                    reminded={listed.reminder}
                    narrowedBy={narrowedBy}
                  />
                )}
              </Groups>
            ) : (
              <Flat found={found}>
                {(tasks) => (
                  <FoundTasks
                    tasks={tasks}
                    from={data}
                    phone={phone}
                    reminded={listed.reminder}
                    narrowedBy={narrowedBy}
                  />
                )}
              </Flat>
            )}
          </div>
        )}
      </ListTable>
    </AreaPage>
  )
}

function Filters({
  listed,
  counts,
  projects,
  change,
}: {
  listed: Listed
  counts: ReturnType<typeof filterCounts> | undefined
  projects: readonly ProjectResponse[]
  change: (to: Readonly<Record<string, string | null>>) => void
}) {
  const due = (which: NonNullable<Listed['due']>) =>
    change({ due: listed.due === which ? null : which })
  const project = projects.find((p) => p.id === listed.project)
  return (
    <>
      {space.team && (
        <PersonFilters
          team={space.team}
          person={listed.person}
          countOf={counts?.person}
          onPick={(person) => change({ person })}
        />
      )}
      <FilterChip
        icon={FlagIcon}
        count={counts?.late}
        on={listed.due === 'late'}
        onToggle={() => due('late')}
      >
        Late
      </FilterChip>
      <FilterChip
        icon={PLACE_ICON.calendar}
        count={counts?.soon}
        on={listed.due === 'soon'}
        onToggle={() => due('soon')}
      >
        Due in 14 days
      </FilterChip>
      <FilterChip
        icon={NoDateIcon}
        count={counts?.none}
        on={listed.due === 'none'}
        onToggle={() => due('none')}
      >
        No date
      </FilterChip>
      <FilterChip
        icon={LockIcon}
        count={counts?.waiting}
        on={listed.waiting}
        onToggle={() => change({ waiting: listed.waiting ? null : '1' })}
      >
        Waiting
      </FilterChip>
      <FilterChip
        icon={RemindIcon}
        count={counts?.reminder}
        on={listed.reminder}
        onToggle={() => change({ reminder: listed.reminder ? null : '1' })}
      >
        Reminder set
      </FilterChip>
      <FilterPop
        icon={ByStatusIcon}
        name="Status"
        value={listed.status && STATUS_LABEL[listed.status]}
        onRemove={() => change({ status: null })}
      >
        {(close) => (
          <FilterChoices
            current={listed.status}
            choices={OPEN_STATUSES.map((s) => ({
              value: s,
              label: STATUS_LABEL[s],
              mark: <StatusMark status={s} size={16} />,
              ...(counts && { count: counts.status(s) }),
            }))}
            onPick={(status) => {
              change({ status })
              close()
            }}
          />
        )}
      </FilterPop>
      <FilterPop
        icon={KIND_ICON.project}
        name="Project"
        value={listed.project === null ? null : (project?.name ?? 'A project')}
        onRemove={() => change({ project: null })}
      >
        {(close) => (
          <FilterChoices
            current={listed.project as string | null}
            choices={projects.map((p) => ({
              value: p.id as string,
              label: p.name,
              mark: <ProjectSquare project={p} />,
              count: openTasksOf(p),
            }))}
            onPick={(id) => {
              change({ project: id })
              close()
            }}
          />
        )}
      </FilterPop>
    </>
  )
}

/** A project after another, each under its head, which folds it away; which are is remembered. */
function Groups({
  projects,
  countOf,
  children,
}: {
  projects: readonly ProjectResponse[]
  countOf: (project: ProjectResponse) => number
  children: (project: ProjectResponse) => ReactNode
}) {
  const [folded, setFolded] = useState<ReadonlySet<string>>(loadFoldedProjects)
  const toggle = (id: ProjectId) => {
    const next = new Set(folded)
    if (!next.delete(id)) next.add(id)
    setFolded(next)
    saveFoldedProjects(next)
  }
  return projects.map((p) => {
    const isFolded = folded.has(p.id)
    const Fold = isFolded ? CollapseIcon : ExpandIcon
    return (
      <section
        key={p.id}
        aria-label={p.name}
        data-task-group={p.id}
        className="border-t border-line first-of-type:border-t-0"
      >
        <div
          className={`flex h-9 items-center gap-1.5 border-b border-line bg-band px-3 max-lg:sticky max-lg:top-[calc(var(--list-bar)-0.75rem)] max-lg:h-11 ${LAYER.raised}`}
        >
          <button
            type="button"
            aria-label={`${isFolded ? 'Expand' : 'Collapse'} ${p.name}`}
            aria-expanded={!isFolded}
            onClick={() => toggle(p.id)}
            className="-ml-1 inline-grid h-9 w-5 shrink-0 place-items-center text-muted hover:text-ink max-lg:tap"
          >
            <Fold size={14} aria-hidden="true" />
          </button>
          <ProjectSquare project={p} />
          <h2 className="ml-0.5 min-w-0 truncate text-head text-ink">
            <Link
              to={`/projects/${p.id}`}
              title={p.name}
              className="hover:underline max-lg:block max-lg:min-w-11 max-lg:truncate max-lg:leading-11"
            >
              {p.name}
            </Link>
          </h2>
          <span data-count className="ml-0.5 text-head font-normal text-muted tabular-nums">
            {countOf(p).toLocaleString('en-US')}
          </span>
        </div>
        {!isFolded && children(p)}
      </section>
    )
  })
}

/** Every project's own tree. */
function Trees({
  projects,
  open,
  phone,
}: {
  projects: readonly ProjectResponse[]
  open: readonly OpenTask[]
  phone: boolean
}) {
  const { openId } = useTaskParam()
  const Tree = phone ? PhoneProjectTree : TaskTree
  return (
    <Groups projects={projects} countOf={openTasksOf}>
      {(p) => {
        const own = open.filter((t) => t.task.projectId === p.id)
        return (
          <Near
            projectId={p.id}
            // About as high as its rows will be, so that the page does not jump as they come.
            height={own.length * (phone ? 57 : 37) + 28}
            now={own.some((t) => t.task.id === openId)}
          >
            <Tree projectId={p.id} among />
          </Near>
        )
      }}
    </Groups>
  )
}

/** A project's tree once it is near the window, and room for it until its tasks are here. */
function Near({
  projectId,
  height,
  now,
  children,
}: {
  projectId: ProjectId
  height: number
  /** It has the open task: at once, wherever it is. */
  now: boolean
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  const [near, setNear] = useState(now || typeof IntersectionObserver === 'undefined')
  if (now && !near) setNear(true)
  const tasks = useQuery({ ...projectTasksQuery(projectId), enabled: near })
  useEffect(() => {
    const el = box.current
    if (near || !el) return
    const seen = new IntersectionObserver(
      (at) => {
        if (at.some((a) => a.isIntersecting)) setNear(true)
      },
      { root: el.closest('main'), rootMargin: '900px 0px' },
    )
    seen.observe(el)
    return () => seen.disconnect()
  }, [near])
  return (
    <div ref={box} style={tasks.data || tasks.isError ? undefined : { minHeight: height }}>
      {near && children}
    </div>
  )
}

/** The found tasks in one list, more of them as its end comes near. */
function Flat({
  found,
  children,
}: {
  found: readonly OpenTask[]
  children: (tasks: readonly OpenTask[]) => ReactNode
}) {
  const [limit, setLimit] = useState(AT_A_TIME)
  return (
    <>
      {children(found.slice(0, limit))}
      <MoreRows
        shown={Math.min(limit, found.length)}
        total={found.length}
        page={AT_A_TIME}
        loading={false}
        failed={false}
        onMore={() => setLimit((n) => n + AT_A_TIME)}
      />
    </>
  )
}
