import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { addDays } from '@ctws/core/day'
import {
  useState,
  useSyncExternalStore,
  type KeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react'
import { Link, Navigate, useSearchParams } from 'react-router-dom'
import { longDay, monthDay, ymd } from '../../platform/time/dates'
import { DUE_CHIP, dueTone } from '../../platform/time/dueTone'
import { useNow } from '../../platform/time/useNow'
import { BUTTON, CHOSEN, ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { DetailPane } from '../../platform/ui/DetailPane'
import {
  BackIcon,
  CakeIcon,
  RemindIcon,
  DoneIcon,
  FlagIcon,
  ForwardIcon,
  KIND_ICON,
  RepeatIcon,
} from '../../platform/ui/icons'
import { KIND_ON_TINT, KIND_TEXT, KIND_TINT } from '../../platform/ui/kinds'
import { useTimeZone } from '../auth/useMe'
import { useEveryProject } from '../projects/api'
import { ProjectSquare } from '../projects/ProjectSquare'
import { formatInspect, INSPECT, useInspector } from '../layout/inspectorAddress'
import { useRegistry } from '../registry'
import { lunarWindowQuery } from './api'
import { CalendarFailed } from './CalendarFailed'
import { DayPanel } from './DayPanel'
import { EntryPeople, hasPeople } from './EntryPeople'
import { space } from '../../platform/http/space'
import { PhoneCalendar } from './PhoneCalendar'
import { usePhone } from '../../platform/ui/phone'
import { TABLE_HEAD } from '../../platform/ui/tableHead'
import { dayParts, squareLines, type Placed } from './dayParts'
import { useLunarName } from './lunarName'
import { useCalendarAddress } from './useCalendarAddress'
import {
  lunarMonthsOf,
  lunarSquareName,
  monthRange,
  monthSquares,
  monthTitle,
  shiftMonth,
  STEPS,
  WEEKDAYS,
  weeksOf,
} from './monthGrid'

/** Lines a square shows before it says "+N more". */
const PER_SQUARE = 3
/**
 * From this window width the chosen day stays beside the grid: a square still has about 200 for
 * its names. Under it, a chosen day opens over the grid.
 */
const RESIDENT_QUERY = '(min-width: 1920px)'

const subscribe = (change: () => void) => {
  const query = window.matchMedia(RESIDENT_QUERY)
  query.addEventListener('change', change)
  return () => query.removeEventListener('change', change)
}

/** Whether the window is wide enough for the chosen day to stay beside the grid. */
const useResident = () =>
  useSyncExternalStore(subscribe, () => window.matchMedia(RESIDENT_QUERY).matches)

/** Three lines and the one under them; a team's are more often all full. */
const SQUARE_MIN = space.team ? '8.75rem' : '7.5rem'

/** The key above the grid: each kind of line, in its colour. */
const LEGEND = [
  { label: 'Meeting', swatch: 'bg-meeting' },
  { label: 'Due', swatch: 'bg-line-strong' },
  { label: 'Late', swatch: 'bg-stop' },
  ...(space.team
    ? []
    : [
        { label: 'Birthday', swatch: 'bg-person' },
        { label: 'Follow up', swatch: 'bg-communication' },
        { label: 'Reminder', swatch: 'bg-warn' },
      ]),
]

/**
 * A month of every module's dated things. A day's planned tasks are only counted; the chosen day
 * lists them. Nothing is made in the grid: a meeting has its own page and a deadline belongs to a
 * task.
 */
export function Calendar() {
  const phone = usePhone()
  const [params] = useSearchParams()
  const meeting = params.get('meeting')
  if (meeting !== null) return <Navigate to={{ search: inspecting(params, meeting) }} replace />
  return phone ? <PhoneCalendar /> : <DeskCalendar />
}

/** A bookmark's `?meeting=<id>&at=<occurrence>` as the inspector's address, over its month. */
function inspecting(params: URLSearchParams, id: string): string {
  const next = new URLSearchParams(params)
  const at = next.get('at')
  const month = (at ?? next.get('day'))?.slice(0, 7)
  for (const old of ['meeting', 'at', 'day']) next.delete(old)
  if (month) next.set('month', month)
  if (id) next.set(INSPECT, formatInspect({ type: 'meeting', id, ...(at ? { at } : {}) }))
  return `?${next}`
}

function DeskCalendar() {
  const timeZone = useTimeZone()
  const today = ymd(useNow(), timeZone)
  const { day: picked, cursor, go } = useCalendarAddress(today)
  const resident = useResident()
  const chosen = picked ?? (resident ? today : null)
  // The day the arrow keys are on: the grid is one Tab stop, and this day's number holds it.
  const [focused, setFocused] = useState(chosen ?? today)

  const registry = useRegistry()
  const providers = registry.calendar
  const inspector = useInspector()
  const range = monthRange(cursor)
  // Like every module's entries, the month stepped away from stays drawn until the next one is in;
  // a square whose lunar name failed to load simply has none.
  const lunar = useQuery({ ...lunarWindowQuery(range), placeholderData: keepPreviousData })
  const month = cursor.slice(0, 7)
  const lunarMonths = lunarMonthsOf(useLunarName(`${month}-01`), lunar.data?.days ?? {}, month)
  // One hook per registered module; the registry's list is fixed, so the hook order is too.
  const results = providers.map((p) => ({ moduleId: p.moduleId, ...p.useEntries(range) }))
  const byDay = new Map<string, Placed[]>()
  for (const { moduleId, entries } of results)
    for (const entry of entries) {
      const list = byDay.get(entry.day)
      if (list) list.push({ ...entry, moduleId })
      else byDay.set(entry.day, [{ ...entry, moduleId }])
    }

  // What has a narrow page opens in the inspector, a meeting as the occurrence clicked; else it is
  // a link.
  const thingOf = (entry: Placed) => ({
    type: entry.type,
    id: entry.id,
    ...(entry.recurrenceId ? { at: entry.recurrenceId } : {}),
  })
  const opens = (entry: Placed) => Boolean(registry.relationFor(entry.type).Narrow)
  // Previous and next go along its day.
  const openerIn = (isInPane: boolean) => (entry: Placed) =>
    opens(entry)
      ? () =>
          inspector.show(thingOf(entry), {
            among: squareLines(dayParts(byDay.get(entry.day) ?? []))
              .filter(opens)
              .map(thingOf),
            isInPane,
          })
      : null
  const opener = openerIn(false)

  const squares = monthSquares(cursor)
  // The Tab stop: the day the arrows are on, or this month's first when it is on another month.
  const stop = squares.some((s) => s.day === focused)
    ? focused
    : (squares.find((s) => s.inMonth)?.day ?? focused)
  // The arrows move the day; off this month's squares the month follows. Beside the grid the
  // moved-to day is chosen at once; over it, Enter opens it.
  const onGridKey = (e: KeyboardEvent) => {
    const step = STEPS[e.key]
    if (step === undefined) return
    e.preventDefault()
    const next = addDays(stop, step)
    setFocused(next)
    const off = !squares.some((s) => s.day === next && s.inMonth)
    if (resident || off)
      go({ ...(resident ? { day: next } : {}), ...(off ? { cursor: next } : {}) })
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-day="${next}"] [data-day-number]`)?.focus(),
    )
  }
  // The month stays as it is.
  const leaveDay = (address: URLSearchParams) => {
    address.delete('day')
    if (month !== today.slice(0, 7)) address.set('month', month)
  }
  // Over the grid, closing hands focus back to the square that opened it.
  const closeDay = () => {
    const was = chosen
    go({ day: null, alone: true })
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-day="${was}"] [data-day-number]`)?.focus(),
    )
  }
  const panel = chosen && (
    <DayPanel
      day={chosen}
      today={today}
      parts={dayParts(byDay.get(chosen) ?? [])}
      isReading={results.some((r) => r.isPending)}
      failed={results.some((r) => r.isError)}
      opener={openerIn(!resident)}
      {...(resident ? {} : { onClose: closeDay })}
    />
  )

  return (
    <div className="flex min-h-full flex-1 flex-col gap-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h1 className="text-title text-ink tabular-nums">{monthTitle(cursor)}</h1>
        {lunarMonths.map((name) => (
          <span
            key={name}
            data-lunar-month-name
            lang="zh-Hans"
            className="inline-flex h-5.5 items-center rounded-small bg-hover px-2 text-meta text-muted"
          >
            {name}
          </span>
        ))}
        <span className="ml-2 flex items-center gap-1">
          <button
            type="button"
            aria-label="Previous month"
            onClick={() => go({ cursor: shiftMonth(cursor, -1) })}
            className={ICON_BUTTON}
          >
            <BackIcon size={16} aria-hidden="true" />
          </button>
          <button
            type="button"
            onClick={() => {
              setFocused(today)
              go({ day: today, cursor: today, alone: !resident })
            }}
            className={`${BUTTON.secondary} h-8`}
          >
            Today
          </button>
          <button
            type="button"
            aria-label="Next month"
            onClick={() => go({ cursor: shiftMonth(cursor, 1) })}
            className={ICON_BUTTON}
          >
            <ForwardIcon size={16} aria-hidden="true" />
          </button>
        </span>
        <ul aria-label="Key" className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-1">
          {LEGEND.map(({ label, swatch }) => (
            <li key={label} className="flex items-center gap-1.5 text-meta text-muted">
              <span aria-hidden="true" className={`size-2.5 rounded-small ${swatch}`} />
              {label}
            </li>
          ))}
        </ul>
      </div>

      <CalendarFailed sources={results} />

      <div
        className={`grid min-h-0 flex-1 gap-3 ${resident ? 'grid-cols-[minmax(0,1fr)_var(--width-inspector)]' : ''}`}
      >
        <div
          role="grid"
          aria-label={monthTitle(cursor)}
          onKeyDown={onGridKey}
          className="grid min-w-0 grid-cols-7 overflow-hidden rounded-container border border-line bg-panel"
          style={{
            gridTemplateRows: `2rem repeat(${squares.length / 7}, minmax(${SQUARE_MIN}, 1fr))`,
          }}
        >
          <div role="row" className="contents">
            {WEEKDAYS.map((w, i) => (
              <span
                key={w}
                role="columnheader"
                className={`flex items-center px-3 ${TABLE_HEAD} ${i < 6 ? 'border-r' : ''}`}
              >
                {w}
              </span>
            ))}
          </div>
          {weeksOf(squares).map((week, w, weeks) => (
            <div key={week[0]!.day} role="row" className="contents">
              {week.map(({ day, inMonth }, i) => (
                <Square
                  key={day}
                  day={day}
                  inMonth={inMonth}
                  isToday={day === today}
                  chosen={day === chosen}
                  focusable={day === stop}
                  last={{ column: i === 6, row: w === weeks.length - 1 }}
                  lunar={lunarSquareName(lunar.data?.days[day], lunar.data?.festivals[day])}
                  entries={byDay.get(day) ?? []}
                  today={today}
                  onPick={() => {
                    setFocused(day)
                    go({ day, alone: !resident })
                  }}
                  opener={opener}
                />
              ))}
            </div>
          ))}
        </div>
        {resident && panel && (
          <aside
            aria-label={longDay(chosen, today)}
            className="min-w-0 self-start overflow-hidden rounded-container border border-line bg-panel"
          >
            {panel}
          </aside>
        )}
      </div>

      {!resident && panel && (
        <DetailPane
          label={longDay(chosen, today)}
          onClose={closeDay}
          under={{ title: longDay(chosen, today), leave: leaveDay }}
        >
          {panel}
        </DetailPane>
      )}
    </div>
  )
}

function Square({
  day,
  inMonth,
  isToday,
  chosen,
  focusable,
  last,
  lunar,
  entries,
  today,
  onPick,
  opener,
}: {
  day: string
  inMonth: boolean
  isToday: boolean
  chosen: boolean
  /** The grid's one Tab stop. */
  focusable: boolean
  last: { column: boolean; row: boolean }
  lunar: ReturnType<typeof lunarSquareName>
  entries: Placed[]
  today: string
  onPick: () => void
  opener: (entry: Placed) => (() => void) | null
}) {
  const parts = dayParts(entries)
  const lines = squareLines(parts)
  const shown = fitting(lines, parts.planned.length > 0)
  // The first day of the month beside says its month.
  const named = !inMonth && day.endsWith('-01')
  const noted = entries.some((e) => e.kind === 'day-note')
  // Clicking anywhere on a square chooses its day, except on a line, which opens its thing; the
  // day's number is the button that does it from the keyboard.
  return (
    <div
      role="gridcell"
      aria-selected={chosen}
      data-day={day}
      onClick={onPick}
      className={`flex min-h-0 min-w-0 cursor-pointer flex-col gap-1 overflow-hidden px-2.5 py-2 hover:bg-hover ${
        last.column ? '' : 'border-r'
      } ${last.row ? '' : 'border-b'} border-line ${inMonth ? '' : 'bg-chrome'} ${
        chosen ? 'shadow-[inset_0_0_0_2px_var(--color-ink)]' : ''
      }`}
    >
      <div className="mb-0.5 flex items-baseline justify-between">
        <button
          type="button"
          data-day-number
          tabIndex={focusable ? 0 : -1}
          aria-label={named ? `${monthDay(day)}, ${longDay(day)}` : longDay(day)}
          aria-pressed={chosen}
          aria-current={isToday ? 'date' : undefined}
          // A day of the month beside is quieter, and still reads.
          className={`text-prose tabular-nums ${inMonth ? 'font-medium text-ink' : 'text-muted'}`}
        >
          <span
            className={
              isToday ? `inline-grid h-6.5 min-w-6.5 place-items-center rounded-full ${CHOSEN}` : ''
            }
          >
            {named ? monthDay(day) : Number(day.slice(8))}
          </span>
        </button>
        {noted && (
          <span className="mr-auto ml-1.5 self-center">
            <KIND_ICON.note
              size={12}
              role="img"
              aria-label="Wrap-up note"
              className={KIND_TEXT.note}
            />
          </span>
        )}
        {lunar && (
          <span
            data-lunar-day
            lang="zh-Hans"
            className={`text-meta ${
              !inMonth
                ? 'text-muted'
                : lunar.is === 'festival'
                  ? 'font-medium text-person-t'
                  : lunar.is === 'month'
                    ? 'font-medium text-ink'
                    : 'text-muted'
            }`}
          >
            {lunar.text}
          </span>
        )}
      </div>
      {lines.slice(0, shown).map((entry) => (
        <Line key={entry.key} entry={entry} today={today} open={opener(entry)} />
      ))}
      {/* A team's taller things leave room for one line under them. */}
      <div className={space.team ? 'flex gap-1' : 'contents'}>
        {lines.length > shown && (
          <span className="pl-1.5 text-meta text-muted">{`+${lines.length - shown} more`}</span>
        )}
        {parts.planned.length > 0 && (
          <span data-planned className="pl-1.5 text-meta text-muted">
            {`${parts.planned.length} planned`}
          </span>
        )}
      </div>
    </div>
  )
}

/** How many of a square's things it has room for: with its people, a thing is two lines high. */
function fitting(things: readonly Placed[], hasPlanned: boolean): number {
  // Two such, with nothing to say under them, have the whole square.
  if (things.length === 2 && things.every(hasPeople) && !hasPlanned) return 2
  let used = 0
  const over = things.findIndex((t) => (used += hasPeople(t) ? 2 : 1) > PER_SQUARE)
  return over === -1 ? things.length : over
}

/**
 * How a line looks, by what its date is to the thing: late is red, due today or tomorrow amber, a deadline
 * met struck through and quiet.
 */
function lineLook(entry: Placed, today: string): { tone: string; icon: ReactNode } {
  const late = entry.day < today
  const icon = (Icon: typeof FlagIcon) => <Icon size={12} aria-hidden="true" />
  switch (entry.kind) {
    case 'occurrence':
      return {
        tone: `${KIND_TINT.meeting} ${KIND_ON_TINT.meeting}`,
        icon: icon(entry.repeats ? RepeatIcon : KIND_ICON.meeting),
      }
    case 'follow-up':
      return {
        tone: late ? DUE_CHIP.late : `${KIND_TINT.communication} ${KIND_ON_TINT.communication}`,
        icon: icon(KIND_ICON.communication),
      }
    case 'due':
      if (entry.done) return { tone: 'text-muted line-through', icon: icon(DoneIcon) }
      return {
        tone: DUE_CHIP[dueTone(entry.day, today)],
        icon: icon(FlagIcon),
      }
    case 'birthday':
      return { tone: `${KIND_TINT.person} ${KIND_ON_TINT.person}`, icon: icon(CakeIcon) }
    case 'reminder':
      return { tone: 'bg-warn-bg text-warn-t', icon: icon(RemindIcon) }
    default:
      return { tone: 'bg-hover text-muted', icon: icon(FlagIcon) }
  }
}

/** One thing on a square: its mark, a meeting's time, its name, its project's square; whose it is. */
function Line({ entry, today, open }: { entry: Placed; today: string; open: (() => void) | null }) {
  const projects = useEveryProject()
  const project = entry.projectId ? projects.data?.find((p) => p.id === entry.projectId) : null
  const look = lineLook(entry, today)
  const className = `grid ${hasPeople(entry) ? 'h-12 grid-rows-2' : 'h-6'} min-w-0 shrink-0 grid-cols-[12px_auto_minmax(0,1fr)_auto] items-center gap-x-1.5 rounded-small px-1.5 text-left text-meta font-medium hover:brightness-95 ${look.tone}`
  const stop = (e: MouseEvent) => e.stopPropagation()
  const body = (
    <>
      {look.icon}
      <span className="font-mono tabular-nums">{entry.kind === 'occurrence' && entry.time}</span>
      <span className="truncate">
        {entry.title}
        {/* The zone it was agreed in, when that is not the account's: whose time it is. */}
        {entry.zone && <span className="font-normal"> {entry.zone}</span>}
      </span>
      {project ? <ProjectSquare project={project} /> : <span />}
      {entry.projectName && <span className="sr-only">, {entry.projectName}</span>}
      <EntryPeople entry={entry} className="col-span-full" />
    </>
  )
  return open ? (
    <button
      type="button"
      // The grid is one Tab stop; from the keyboard, Enter opens the day, which lists it.
      tabIndex={-1}
      data-entry={entry.kind}
      title={entry.title}
      onClick={(e) => {
        stop(e)
        open()
      }}
      className={className}
    >
      {body}
    </button>
  ) : (
    <Link
      to={entry.to}
      tabIndex={-1}
      data-entry={entry.kind}
      title={entry.title}
      onClick={stop}
      className={className}
    >
      {body}
    </Link>
  )
}
