import { useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../../platform/http/gone'
import { Block, BlockFailed } from '../../../../platform/ui/Block'
import { ToDoIcon } from '../../../../platform/ui/icons'
import { PhoneSection } from '../../../../platform/ui/PhoneSection'
import { StatusMark } from '../../../../platform/ui/StatusMark'
import { NewTag } from '../../components/TaskPerson'
import { PathAndPerson } from './TaskLine'
import { readyQuery, todayQuery } from '../../api'
import { offeredReady } from '../../logic/today'
import { ALL_ROW, TODAY_LISTS } from '../../components/TodayLists'
import {
  AllInInspector,
  AmongContext,
  OpensBeside,
  useShowInInspector,
} from '../../../../shell/inspector'
import { useSaysEmpty } from '../../../../shell/rows'
import { openHref } from '../../logic/crumb'
import { ReadyActions } from './planParts'

/** How many leaves the block offers; the rest are its "All N", beside it. */
const SHOWN = 5
/** On a phone, which has the page's width for them: most teams' all. */
const SHOWN_ON_PHONE = 10

function useOffered(today: string) {
  const ready = useQuery(readyQuery(today))
  // What Today's own lists already have is not offered again here.
  const listed = useQuery(todayQuery(today)).data ?? []
  const offered = offeredReady(ready.data ?? [], listed)
  const none = ready.data !== undefined && offered.length === 0
  useSaysEmpty(none)
  return { ready, offered, none }
}

/** The same on the phone of a team: the two buttons have a line of their own under each. */
export function ReadyPhone({ today }: { today: string }) {
  const { ready, offered, none } = useOffered(today)
  const inspect = useShowInInspector()
  const head = { icon: <ToDoIcon size={14} className="text-task" />, title: 'Ready to start' }
  if (isUnread(ready))
    return (
      <PhoneSection
        {...head}
        foot={<BlockFailed what="tasks ready to start" onRetry={() => void ready.refetch()} />}
      />
    )
  if (!ready.data || none) return null
  return (
    <PhoneSection
      {...head}
      count={offered.length}
      foot={
        offered.length > SHOWN_ON_PHONE && (
          <AllInInspector list={TODAY_LISTS.ready} count={offered.length} className={ALL_ROW} />
        )
      }
    >
      {offered.slice(0, SHOWN_ON_PHONE).map((t) => (
        <li
          key={t.id}
          data-ready-row={t.id}
          className="grid grid-cols-[44px_minmax(0,1fr)] gap-x-1 pt-1.5 pr-3.5 pb-2.5"
        >
          <span className="grid h-11 place-items-center">
            <StatusMark status={t.status} size={20} />
          </span>
          <button
            type="button"
            onClick={() => inspect({ type: 'task', id: t.id })}
            className="flex min-h-11 min-w-0 flex-col justify-center text-left [&_[data-row-path]]:text-row-sub"
          >
            <span
              data-row-title
              className="line-clamp-2 max-w-full wrap-anywhere text-row text-ink"
            >
              <NewTag task={t} />
              {t.title}
            </span>
            <PathAndPerson
              task={{ ...t, parentTitle: t.path.at(-1)?.title ?? null }}
              person={t.assignee}
            />
          </button>
          <span className="col-start-2 flex min-h-11 items-center justify-self-end">
            <ReadyActions task={t} day={today} />
          </span>
        </li>
      ))}
    </PhoneSection>
  )
}

/**
 * Ready to start: leaves waiting for nothing and not already on Today's lists, each with Plan and
 * Start. Two lines a row, its own columns: what it is, and where it sits.
 */
export function ReadyBlock({ today }: { today: string }) {
  const { ready, offered, none } = useOffered(today)
  const rows = offered.slice(0, SHOWN)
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
                  <PathAndPerson
                    task={{ ...t, parentTitle: t.path.at(-1)?.title ?? null }}
                    person={t.assignee}
                  />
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
