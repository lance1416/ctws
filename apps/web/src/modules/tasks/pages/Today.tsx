import type { TaskId, TodayTaskResponse } from '@ctws/contracts'
import { clockTime } from '@ctws/core/clock'
import { useQueries, useQuery } from '@tanstack/react-query'
import { useCallback, useRef, useState, type CSSProperties } from 'react'
import { isUnread } from '../../../platform/http/gone'
import { longDay, ymd } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { Block, BlockFailed } from '../../../platform/ui/Block'
import { Waiting } from '../../../platform/ui/Waiting'
import { inColumns, splitColumns, useColumns } from '../../../platform/ui/columns'
import { CarriedIcon, FlagIcon, InProgressIcon, PLACE_ICON } from '../../../platform/ui/icons'
import { useTimeZone } from '../../../shell/auth'
import { useLunarName } from '../../../shell/calendar'
import { useRegistry, type Registry } from '../../../shell/registry'
import { dueTodayAt, SaysEmpty } from '../../../shell/rows'
import { readyQuery, todayQuery } from '../api'
import { StatusMark } from '../../../platform/ui/StatusMark'
import { TaskDetail } from '../components/TaskDetail'
import { useTaskParam } from '../components/tree/useTreeParams'
import { carriedFrom } from '../logic/todayMarks'
import { isFinished } from '../logic/status'
import { offeredReady, todaySegments } from '../logic/today'
import { DoneButton, LINE, TaskLine, TaskPath, TitleOver } from './today/TaskLine'
import { Timeline } from './today/Timeline'
import { TopLine } from './today/TopLine'
import { MoveAllMenu, PlanButtons } from './today/planParts'
import { minutesInto, minutesOf, type TimedItem } from './today/dayLine'
import { useOthersToday, useTodayRows } from './today/useTodayRows'
import { ALL_ROW, TODAY_LISTS } from '../components/TodayLists'
import { AllInInspector } from '../../../shell/inspector'
import { RowAction } from '../components/RowAction'
import { usePhone } from '../../../platform/ui/phone'
import { WrapUpButton, WrapUpLine } from './wrapUp/WrapUpEntry'
import { PhoneToday } from './today/PhoneToday'

/** A block shows this many before its "All 12", which opens the rest beside it. */
const SHOWN = 5

/**
 * Today: what to move next. The day on one timeline across the top; then, on the left, what is in
 * progress, what is planned and what is late, all in one set of columns; on the right, the blocks
 * the modules add.
 */
export function Today() {
  return usePhone() ? <PhoneToday /> : <DeskToday />
}

function DeskToday() {
  const timeZone = useTimeZone()
  // Kept current while the page sits open: the now line, the date and which day is today follow
  // it, and so do the server's lists, keyed by the day.
  const now = useNow()
  const day = ymd(now, timeZone)
  const today = useQuery(todayQuery(day))
  const others = useOthersToday(day)
  const registry = useRegistry()
  const lunar = useLunarName(day)
  // In the address, as on a project page: opening another row is a navigation, so Back
  // closes it.
  const { openId, setOpenId } = useTaskParam()
  const rows = today.data ?? []

  const { titles, pane, setStatus, patch, replan, planAll, onRowKeyDown, shown } = useTodayRows({
    day,
    rows,
    settled: today.isSuccess,
    openId,
    setOpenId,
  })
  const { openTask } = pane
  const { inProgress, planned, overdue } = todaySegments(shown(rows))

  // Not held to a width: the page's columns are what its width gives.
  const page = useRef<HTMLDivElement>(null)
  const columns = useColumns(page)
  const { main: taskColumns, side } = splitColumns(columns)
  // Which blocks have said they have nothing. They stay mounted, out of the columns, so they come
  // back by themselves.
  const [empties, setEmpties] = useState<ReadonlySet<string>>(new Set())
  const says = useCallback((key: string, empty: boolean) => {
    setEmpties((was) => {
      if (was.has(key) === empty) return was
      const now = new Set(was)
      if (empty) now.add(key)
      else now.delete(key)
      return now
    })
  }, [])
  const filled = registry.todayBlocks.filter((b) => !empties.has(keyOf(b)))
  const nothingIn = registry.todayBlocks.filter((b) => empties.has(keyOf(b)))
  const sideColumns = inColumns(filled, side)
  // How tall each block on the side is, and whether it is there, is its data's to say: the side
  // waits whole the first time, as the tasks do. Watched only: each block reads its own. Once
  // drawn it stays: a new day is read by the blocks in place.
  const allIn = useQueries({
    queries: registry.todayBlocks.map((b) => ({ queryKey: b.key(day), enabled: false })),
    combine: (results) => results.every((r) => !r.isPending),
  })
  const [sideIn, setSideIn] = useState(allIn)
  if (allIn && !sideIn) setSideIn(true)

  // The timed things: meetings from their module, and deadlines today at a time.
  const nowClock = clockTime(now, timeZone)
  const nowMinutes = minutesOf(nowClock)
  const timed: TimedItem[] = [
    ...others.entries.flatMap((e): TimedItem[] => {
      if (e.type !== 'meeting' || !e.startsAt) return []
      const start = minutesInto(day, new Date(e.startsAt), timeZone)
      const end = e.endsAt ? minutesInto(day, new Date(e.endsAt), timeZone) : undefined
      // Begun yesterday, it is of today only until it ends.
      if (start < 0 && (end ?? start) <= nowMinutes) return []
      return [
        { key: e.key, kind: 'meeting', title: e.title, start, end, joinUrl: e.joinUrl, to: e.to },
      ]
    }),
    ...[...inProgress, ...planned].flatMap((t): TimedItem[] => {
      const at = dueTodayAt(t.dueAt, day, timeZone)
      if (!at) return []
      const to = `?task=${t.id}`
      return [{ key: `task:${t.id}`, kind: 'due', title: t.title, start: minutesOf(at), to }]
    }),
  ]

  const line = (t: TodayTaskResponse, action: React.ReactNode) => (
    <TaskLine
      key={t.id}
      task={t}
      today={day}
      timeZone={timeZone}
      rowRef={titles.ref(t.id)}
      onOpen={() => setOpenId(t.id)}
      onKeyDown={(e) => onRowKeyDown(e, t)}
      onStatus={(status) => setStatus(t.id, status)}
      action={action}
    />
  )

  return (
    <div ref={page} className="flex w-full flex-col gap-3.5">
      <header className="flex items-center gap-3.5">
        <h1 id="today-heading" tabIndex={-1} className="text-title text-ink focus:outline-none">
          {longDay(day)}
        </h1>
        {lunar && (
          <span
            data-lunar-day
            className="inline-flex h-5.5 items-center rounded-control bg-hover px-2 text-meta text-muted"
          >
            {lunar}
          </span>
        )}
        <span aria-hidden="true" className="flex-1" />
        <WrapUpButton />
        <span data-now-clock className="font-mono text-ui text-muted">
          {nowClock}
        </span>
      </header>
      <TopLine late={overdue.length} now={now} zone={timeZone} />
      <WrapUpLine now={nowClock} />

      <Timeline
        items={timed}
        nowMinutes={nowMinutes}
        failed={others.failed}
        onRetry={others.retry}
      />

      <div
        data-today-columns={columns}
        className="grid min-w-0 grid-cols-1 items-start gap-3 lg:grid-cols-[repeat(var(--columns),minmax(0,1fr))]"
        style={{ '--columns': columns, '--tasks': taskColumns, '--side': side } as CSSProperties}
      >
        <div className="flex min-w-0 flex-col gap-3 lg:col-span-(--tasks)">
          {isUnread(today) ? (
            <Block title="Today">
              <BlockFailed what="tasks for today" onRetry={() => void today.refetch()} />
            </Block>
          ) : today.isPending ? (
            // Which of its blocks show, and in what order, is the data's to say: it waits whole.
            <Waiting />
          ) : (
            <>
              {/* Left column blocks keep their order and are not drawn empty. */}
              {inProgress.length > 0 && (
                <Block
                  badge={{ icon: InProgressIcon, tint: 'bg-go-bg text-go' }}
                  title="In progress"
                  count={inProgress.length}
                >
                  <ul className="p-1.5">
                    {inProgress
                      .slice(0, SHOWN)
                      .map((t) =>
                        line(
                          t,
                          <DoneButton
                            id={t.id}
                            title={t.title}
                            onDone={() => setStatus(t.id, 'done')}
                          />,
                        ),
                      )}
                  </ul>
                  {inProgress.length > SHOWN && (
                    <AllInInspector
                      list={TODAY_LISTS.inProgress}
                      count={inProgress.length}
                      className={ALL_ROW}
                    />
                  )}
                </Block>
              )}

              <PlannedBlock
                planned={planned}
                listed={rows}
                day={day}
                line={line}
                onPlan={(id) => patch(id, { scheduledOn: day })}
                onMove={replan}
              />

              {overdue.length > 0 && (
                <OverdueBlock
                  overdue={overdue}
                  day={day}
                  line={line}
                  // A plan, not a new deadline: the deadline stays, and so does how late it is.
                  onMove={(id, to) => patch(id, { scheduledOn: to })}
                  onMoveAll={planAll}
                />
              )}
            </>
          )}
        </div>

        {!sideIn && (
          <div data-today-side-waiting className="min-w-0 lg:col-span-(--side)">
            <Waiting />
          </div>
        )}
        {/* Drawn hidden till then, so each block reads what it shows. */}
        {sideColumns.map((blocks) => (
          <div
            key={`${blocks[0]!.moduleId}:${blocks[0]!.id}`}
            data-today-side
            hidden={!sideIn}
            className="flex min-w-0 flex-col gap-3"
          >
            {blocks.map((b) => (
              <SideBlock key={keyOf(b)} block={b} day={day} says={says} />
            ))}
            {blocks.at(-1) === filled.at(-1) && <NothingToday blocks={nothingIn} />}
          </div>
        ))}
        {sideIn && filled.length === 0 && (
          <div className="min-w-0 lg:col-span-(--side)">
            <NothingToday blocks={nothingIn} />
          </div>
        )}
        <div hidden>
          {nothingIn.map((b) => (
            <SideBlock key={keyOf(b)} block={b} day={day} says={says} />
          ))}
        </div>
      </div>

      {openTask && (
        // A change that takes the task off this page closes the pane with it, as on every list
        // (`useRowPane`).
        <TaskDetail key={openTask.id} task={openTask} onClose={pane.close} />
      )}
    </div>
  )
}

type Beside = Registry['todayBlocks'][number]
const keyOf = (b: Beside) => `${b.moduleId}:${b.id}`

/** One block on the right, told apart when it says it has nothing. */
function SideBlock({
  block: b,
  day,
  says,
}: {
  block: Beside
  day: string
  says: (key: string, empty: boolean) => void
}) {
  const key = keyOf(b)
  const say = useCallback((empty: boolean) => says(key, empty), [says, key])
  return (
    <SaysEmpty value={say}>
      <b.Block today={day} />
    </SaysEmpty>
  )
}

const OR = new Intl.ListFormat('en-GB', { type: 'disjunction' })

/** The blocks with nothing, by name, in one line under the ones with something. */
function NothingToday({ blocks }: { blocks: readonly Beside[] }) {
  if (blocks.length === 0) return null
  return (
    // A block's last row done, the focus comes here from it (`focusAfter`).
    <p
      data-nothing-today
      tabIndex={-1}
      className="px-3.5 py-2 text-ui text-muted focus:outline-none"
    >
      Nothing today in {OR.format(blocks.map((b) => b.title))}.
    </p>
  )
}

type Line = (t: TodayTaskResponse, action: React.ReactNode) => React.ReactNode

/**
 * A planned row's other days, over what it says of its plan: under the pointer, with the keyboard
 * in the row, or with its calendar open. Without a pointer to hover, its words stay.
 */
const DAYS =
  'relative pointer-events-none opacity-0 group-hover/line:pointer-events-auto group-hover/line:opacity-100 group-has-focus-visible/line:pointer-events-auto group-has-focus-visible/line:opacity-100 has-aria-expanded:pointer-events-auto has-aria-expanded:opacity-100'
const UNDER_DAYS =
  'group-hover/line:opacity-0 group-has-focus-visible/line:opacity-0 group-has-aria-expanded/line:opacity-0'

/**
 * Planned for today: planned for today with no time of its own, and plans carried over from a day
 * already gone, said on the right. With nothing planned, the tasks ready to start, each with Plan.
 */
function PlannedBlock({
  planned,
  listed,
  day,
  line,
  onPlan,
  onMove,
}: {
  planned: TodayTaskResponse[]
  /** Everything on Today's lists, which is not offered again. */
  listed: readonly TodayTaskResponse[]
  day: string
  line: Line
  onPlan: (id: TaskId) => void
  onMove: (id: TaskId, to: string) => void
}) {
  // Turned on as the last plan leaves, it takes the list Ready to start holds rather than read it
  // again: a read now, with that write still on the way, would bring the finished task back.
  const ready = useQuery({ ...readyQuery(day), enabled: planned.length === 0, staleTime: Infinity })
  const badge = { icon: PLACE_ICON.calendar, tint: 'bg-hover text-muted' }
  const offered = offeredReady(ready.data ?? [], listed).slice(0, SHOWN)
  // Nothing planned and nothing to offer: its head alone, as any empty block is.
  if (planned.length === 0 && offered.length === 0)
    return <Block badge={badge} title="Planned for today" empty="Nothing yet" />
  if (planned.length === 0)
    return (
      <Block badge={badge} title="Planned for today" count="Nothing yet">
        <ul className="p-1.5">
          {offered.map((t) => (
            <li key={t.id} data-plan-row={t.id} className={LINE}>
              {/* Its status, as every task row starts. */}
              <StatusMark status={t.status} size={16} />
              <TitleOver
                title={<span className="max-w-full truncate text-ui text-ink">{t.title}</span>}
                under={<TaskPath task={{ ...t, parentTitle: t.path.at(-1)?.title ?? null }} />}
              />
              <span className="max-lg:hidden" />
              <RowAction
                label={`Plan “${t.title}” for today`}
                onPress={() => onPlan(t.id)}
                className="justify-self-end"
              >
                Plan
              </RowAction>
            </li>
          ))}
        </ul>
      </Block>
    )
  return (
    <Block badge={badge} title="Planned for today" count={planned.length}>
      <ul className="p-1.5">
        {planned.map((t) => {
          const moves = !isFinished(t.status)
          return line(
            t,
            <span className="grid items-center justify-items-end *:col-start-1 *:row-start-1">
              {t.scheduledOn !== null && t.scheduledOn < day && (
                <span
                  data-date-hint="carried"
                  className={`inline-flex items-center gap-1 text-meta whitespace-nowrap text-muted italic ${moves ? UNDER_DAYS : ''}`}
                >
                  <CarriedIcon size={12} aria-hidden="true" />
                  {carriedFrom(t.scheduledOn, day)}
                </span>
              )}
              {moves && (
                <span className={DAYS}>
                  <PlanButtons task={t} day={day} onMove={onMove} late={false} verb="Move" />
                </span>
              )}
            </span>,
          )
        })}
      </ul>
    </Block>
  )
}

/**
 * Overdue: what is late, how late, and the days it can move to, which make it a plan. The deadline
 * stays: the row leaves Overdue for that day, comes back on it in Planned for today, still "N days
 * late", and is overdue again the day after if it is still open. Past five, the head moves them all
 * at once. A parent has no plan of its own: its row offers no day, and moving them all passes it
 * by.
 */
function OverdueBlock({
  overdue,
  day,
  line,
  onMove,
  onMoveAll,
}: {
  overdue: TodayTaskResponse[]
  day: string
  line: Line
  onMove: (id: TaskId, to: string) => void
  onMoveAll: (ids: TaskId[], to: string) => void
}) {
  const shown = overdue.slice(0, SHOWN)
  return (
    <Block
      badge={{ icon: FlagIcon, tint: 'bg-stop-bg text-stop' }}
      title="Overdue"
      count={overdue.length}
      actions={
        overdue.length > SHOWN && <MoveAllMenu overdue={overdue} day={day} onMoveAll={onMoveAll} />
      }
    >
      <ul className="p-1.5">
        {shown.map((t) => line(t, <PlanButtons task={t} day={day} onMove={onMove} />))}
      </ul>
      {overdue.length > SHOWN && (
        <AllInInspector list={TODAY_LISTS.overdue} count={overdue.length} className={ALL_ROW} />
      )}
    </Block>
  )
}
