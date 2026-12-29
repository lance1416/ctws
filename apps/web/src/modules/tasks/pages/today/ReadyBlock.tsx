import { useQuery } from '@tanstack/react-query'
import { Block, BlockFailed } from '../../../../platform/ui/Block'
import { ToDoIcon } from '../../../../platform/ui/icons'
import { ProjectSquare, useEveryProject } from '../../../../shell/projects'
import { readyQuery, todayQuery } from '../../api'
import { offeredReady } from '../../logic/today'
import { ALL_ROW, TODAY_LISTS } from '../../components/TodayLists'
import { AllInInspector, OpensBeside } from '../../../../shell/inspector'
import { useSaysEmpty } from '../../../../shell/rows'
import { openHref } from '../../logic/crumb'
import { ReadyActions } from './planParts'

/** How many leaves the block offers; the rest are its "All N", beside it. */
const SHOWN = 5

/**
 * Ready to start: leaves waiting for nothing and not already on Today's lists, each with Plan and
 * Start. Two lines a row, its own columns: what it is, and where it sits.
 */
export function ReadyBlock({ today }: { today: string }) {
  const ready = useQuery(readyQuery(today))
  // What the left column already lists is not offered again here.
  const listed = useQuery(todayQuery(today)).data ?? []
  const projects = useEveryProject()
  const offered = offeredReady(ready.data ?? [], listed)
  const rows = offered.slice(0, SHOWN)
  const none = ready.isSuccess && rows.length === 0
  useSaysEmpty(none)
  const badge = { icon: ToDoIcon, tint: 'bg-task-bg text-task' }
  if (ready.isError)
    return (
      <Block badge={badge} title="Ready to start">
        <BlockFailed what="tasks ready to start" onRetry={() => void ready.refetch()} />
      </Block>
    )
  if (none) return null
  return (
    <Block badge={badge} title="Ready to start" count={offered.length}>
      <ul className="p-1.5">
        {rows.map((t) => {
          const project = projects.data?.find((p) => p.id === t.projectId)
          const where = t.path.at(-1)?.title ?? t.projectName
          return (
            <li
              key={t.id}
              data-ready-row={t.id}
              // The circle in a cell as wide as the block's badge, under it; the title under its name.
              className="grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-2 rounded-control px-1.5 py-1 hover:bg-hover"
            >
              <ToDoIcon size={16} aria-hidden="true" className="justify-self-center text-muted" />
              {/* In the inspector: the page's own pane is for the tasks on Today's lists. */}
              <OpensBeside
                thing={{ type: 'task', id: t.id }}
                to={openHref(t.projectId, t.id)}
                className="group/title flex min-w-0 flex-col rounded-control py-1 text-left"
              >
                <span className="truncate text-ui text-ink group-hover/title:underline">
                  {t.title}
                </span>
                <span className="inline-flex min-w-0 items-center gap-1.5 text-meta text-muted">
                  {project && <ProjectSquare project={project} />}
                  <span className="truncate">{where}</span>
                </span>
              </OpensBeside>
              <ReadyActions task={t} day={today} />
            </li>
          )
        })}
      </ul>
      {offered.length > SHOWN && (
        <AllInInspector list={TODAY_LISTS.ready} count={offered.length} className={ALL_ROW} />
      )}
    </Block>
  )
}
