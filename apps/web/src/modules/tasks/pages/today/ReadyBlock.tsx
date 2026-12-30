import { useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../../platform/http/gone'
import { Block, BlockFailed } from '../../../../platform/ui/Block'
import { ToDoIcon } from '../../../../platform/ui/icons'
import { TaskPath } from './TaskLine'
import { readyQuery, todayQuery } from '../../api'
import { offeredReady } from '../../logic/today'
import { ALL_ROW, TODAY_LISTS } from '../../components/TodayLists'
import { AllInInspector, AmongContext, OpensBeside } from '../../../../shell/inspector'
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
  const offered = offeredReady(ready.data ?? [], listed)
  const rows = offered.slice(0, SHOWN)
  const none = ready.data !== undefined && rows.length === 0
  useSaysEmpty(none)
  const badge = { icon: ToDoIcon, tint: 'bg-task-bg text-task' }
  if (isUnread(ready))
    return (
      <Block badge={badge} title="Ready to start">
        <BlockFailed what="tasks ready to start" onRetry={() => void ready.refetch()} />
      </Block>
    )
  if (none) return null
  return (
    <Block badge={badge} title="Ready to start" count={offered.length}>
      <AmongContext.Provider value={rows.map((t) => ({ type: 'task', id: t.id }))}>
        <ul className="p-1.5">
          {rows.map((t) => {
            return (
              <li
                key={t.id}
                data-ready-row={t.id}
                // The circle in a cell as wide as the block's badge, under it; the title under its name.
                className="grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-2 rounded-control px-1.5 py-1 hover:bg-hover"
              >
                <ToDoIcon size={16} aria-hidden="true" className="justify-self-center text-muted" />
                {/* In the inspector: the page's own pane is for the tasks on Today's lists. */}
                <span className="flex min-w-0 flex-col items-start py-1">
                  <OpensBeside
                    thing={{ type: 'task', id: t.id }}
                    to={openHref(t.projectId, t.id)}
                    className="max-w-full truncate text-ui text-ink hover:underline max-lg:tap"
                  >
                    {t.title}
                  </OpensBeside>
                  <TaskPath task={{ ...t, parentTitle: t.path.at(-1)?.title ?? null }} />
                </span>
                <ReadyActions task={t} day={today} />
              </li>
            )
          })}
        </ul>
      </AmongContext.Provider>
      {offered.length > SHOWN && (
        <AllInInspector list={TODAY_LISTS.ready} count={offered.length} className={ALL_ROW} />
      )}
    </Block>
  )
}
