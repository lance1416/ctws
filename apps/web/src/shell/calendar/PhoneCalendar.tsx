import { addDays } from '@ctws/core/day'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type KeyboardEvent, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { longDay, ymd } from '../../platform/time/dates'
import { DUE_MARK, dueTone } from '../../platform/time/dueTone'
import { useNow } from '../../platform/time/useNow'
import { CHOSEN, ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { Waiting } from '../../platform/ui/Waiting'
import {
  BackIcon,
  CakeIcon,
  DoneIcon,
  FlagIcon,
  ForwardIcon,
  JoinIcon,
  KIND_ICON,
  RemindIcon,
  RepeatIcon,
  ToDoIcon,
} from '../../platform/ui/icons'
import { linkLabel } from '../../platform/ui/url'
import { useTimeZone } from '../auth/useMe'
import { PhoneHead } from '../layout/PhoneHead'
import { useEveryProject } from '../projects/api'
import { ProjectSquare } from '../projects/ProjectSquare'
import { useRegistry } from '../registry'
import { useInspector } from '../layout/inspectorAddress'
import { lunarWindowQuery } from './api'
import { useLunarName } from './lunarName'
import { CalendarFailed } from './CalendarFailed'
import { useCalendarAddress } from './useCalendarAddress'
import { WrapUpOf } from './WrapUpOf'
import { dayParts, type Placed } from './dayParts'
import { EntryPeople } from './EntryPeople'
import {
  lunarSquareName,
  monthRange,
  monthSquares,
  shiftMonth,
  STEPS,
  WEEKDAYS,
  weeksOf,
} from './monthGrid'

const DISC = 'M4 1a3 3 0 0 1 0 6a3 3 0 0 1 0 -6z'
/** A disc with a smaller one, turned the other way, out of its middle. */
const RING =
  'M4 0.5a3.5 3.5 0 0 1 0 7a3.5 3.5 0 0 1 0 -7zM4 2.25a1.75 1.75 0 0 0 0 3.5a1.75 1.75 0 0 0 0 -3.5z'

/**
 * A square's dots, one a kind, in this order: each kind its own shape as well as its own colour, in
 * a box of 8. There is room for three; of more, two and a plus. The square's name says every kind,
 * and how many of each.
 */
const DOTS = [
  { kind: 'occurrence', words: ['meeting', 'meetings'], tone: 'fill-meeting', shape: DISC },
  { kind: 'due', words: ['deadline', 'deadlines'], tone: 'fill-warn', shape: 'M1 1h6v6h-6z' },
  {
    kind: 'follow-up',
    words: ['follow-up', 'follow-ups'],
    tone: 'fill-communication',
    shape: 'M4 0l4 4l-4 4l-4 -4z',
  },
  { kind: 'birthday', words: ['birthday', 'birthdays'], tone: 'fill-person', shape: RING },
  {
    kind: 'reminder',
    words: ['reminder', 'reminders'],
    tone: 'fill-warn',
    shape: 'M4 0.5l4 7h-8z',
  },
] as const
/** A day with a note of its own says so after those, however many there are. */
const NOTED = {
  kind: 'day-note',
  words: ['wrap-up note', 'wrap-up notes'],
  tone: 'fill-note',
  shape: 'M0 2.75h8v2.5h-8z',
} as const

/** In the third place: the day has more kinds than those before it. */
const MORE = {
  kind: 'more',
  tone: 'fill-muted',
  shape: 'M3.25 0.5h1.5v2.75h2.75v1.5h-2.75v2.75h-1.5v-2.75h-2.75v-1.5h2.75z',
} as const

/**
 * A sign's colour: its kind's own, but a deadline's says how near it is, and a follow-up's when it
 * is late. `over` when none of them asks for anything any more.
 */
function signTone(of: { kind: string; tone: string }, day: string, today: string, over: boolean) {
  const due = dueTone(day, today, over)
  if (of.kind === 'due') return DUE_MARK[due]
  return of.kind === 'follow-up' && due === 'late' ? DUE_MARK.late : of.tone
}

function Sign({
  of,
  tone = of.tone,
}: {
  of: (typeof DOTS)[number] | typeof NOTED | typeof MORE
  tone?: string
}) {
  return (
    <svg
      data-sign={of.kind}
      data-more={of === MORE || undefined}
      viewBox="0 0 8 8"
      className={`size-2 ${tone}`}
    >
      <path d={of.shape} />
    </svg>
  )
}

/** Calls are named by their service, as a person says them; anything else by its host. */
const CALLS: [RegExp, string][] = [
  [/(^|\.)meet\.google\.com$/, 'Google Meet'],
  [/(^|\.)zoom\.us$/, 'Zoom'],
  [/(^|\.)teams\.microsoft\.com$/, 'Microsoft Teams'],
]
const callName = (url: string) => {
  const host = linkLabel(url).split('/')[0] ?? url
  return CALLS.find(([re]) => re.test(host))?.[1] ?? host
}

/**
 * The calendar on a phone: a dot for each kind of thing on a day, and the chosen day under the
 * month. The grid and the day scroll as one page.
 */
export function PhoneCalendar() {
  const timeZone = useTimeZone()
  const today = ymd(useNow(), timeZone)
  const { day: picked, cursor, go } = useCalendarAddress(today)
  const chosen = picked ?? today
  const registry = useRegistry()
  const range = monthRange(cursor)
  const lunar = useQuery({ ...lunarWindowQuery(range), placeholderData: keepPreviousData })
  const results = registry.calendar.map((p) => ({ moduleId: p.moduleId, ...p.useEntries(range) }))
  const byDay = new Map<string, Placed[]>()
  for (const { moduleId, entries } of results)
    for (const entry of entries) {
      const list = byDay.get(entry.day)
      if (list) list.push({ ...entry, moduleId })
      else byDay.set(entry.day, [{ ...entry, moduleId }])
    }
  const squares = monthSquares(cursor)
  const [y, m] = cursor.split('-').map(Number) as [number, number]
  const title = new Intl.DateTimeFormat('en-US', {
    month: 'long',
    ...(y === Number(today.slice(0, 4)) ? {} : { year: 'numeric' }),
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(y, m - 1, 1)))
  const parts = dayParts(byDay.get(chosen) ?? [])
  const hasNote = (byDay.get(chosen) ?? []).some((e) => e.kind === NOTED.kind)
  // The chosen day's lunar name in full, its month too.
  const chosenLunar = useLunarName(chosen)

  // One Tab stop for the grid: the chosen day, or the month's first when that is in another month.
  const stop = squares.some((s) => s.day === chosen)
    ? chosen
    : (squares.find((s) => s.inMonth)?.day ?? chosen)
  // The arrows choose the day beside, as on a desk; off this month's squares the month follows.
  const onGridKey = (e: KeyboardEvent) => {
    const step = STEPS[e.key]
    if (step === undefined) return
    e.preventDefault()
    const next = addDays(stop, step)
    const off = !squares.some((s) => s.day === next && s.inMonth)
    go({ day: next, ...(off ? { cursor: next } : {}) })
    requestAnimationFrame(() =>
      document.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus(),
    )
  }

  return (
    <div className="flex flex-col gap-3">
      <PhoneHead
        title={title}
        actions={
          <>
            <button
              type="button"
              aria-label="Previous month"
              onClick={() => go({ cursor: shiftMonth(cursor, -1) })}
              className={`${ICON_BUTTON} size-11`}
            >
              <BackIcon size={20} aria-hidden="true" />
            </button>
            <button
              type="button"
              aria-label="Next month"
              onClick={() => go({ cursor: shiftMonth(cursor, 1) })}
              className={`${ICON_BUTTON} size-11`}
            >
              <ForwardIcon size={20} aria-hidden="true" />
            </button>
          </>
        }
      />
      <div role="grid" aria-label={title} onKeyDown={onGridKey} className="grid grid-cols-7">
        <div role="row" className="contents">
          {WEEKDAYS.map((w) => (
            <span key={w} role="columnheader" className="pb-1 text-center text-meta text-muted">
              {w}
            </span>
          ))}
        </div>
        {weeksOf(squares).map((week) => (
          <div key={week[0]!.day} role="row" className="contents">
            {week.map(({ day, inMonth }) => {
              const name = lunarSquareName(lunar.data?.days[day], lunar.data?.festivals[day])
              const entries = byDay.get(day) ?? []
              const held = [...DOTS, NOTED].flatMap(({ kind, words: [one, many] }) => {
                const n = entries.filter((e) => e.kind === kind).length
                return n === 0 ? [] : [{ kind, said: `${n} ${n === 1 ? one : many}` }]
              })
              const kinds = new Set(held.map((h) => h.kind))
              const all = DOTS.filter((d) => kinds.has(d.kind))
              const dots = [
                ...(all.length > 3 ? [...all.slice(0, 2), MORE] : all),
                ...(kinds.has(NOTED.kind) ? [NOTED] : []),
              ]
              const isToday = day === today
              return (
                <button
                  key={day}
                  type="button"
                  role="gridcell"
                  data-day={day}
                  aria-selected={day === chosen}
                  aria-current={isToday ? 'date' : undefined}
                  tabIndex={day === stop ? 0 : -1}
                  aria-label={[longDay(day), ...held.map((h) => h.said)].join(', ')}
                  onClick={() => go({ day })}
                  // 2 + the day's 28 + its lunar name's 16 (12 is a phone's smallest text) + the dots' 8.
                  className={`flex h-14.5 flex-col items-center justify-start gap-0.5 rounded-container pt-0.5 ${
                    day === chosen && !isToday ? 'bg-hover' : ''
                  }`}
                >
                  <span
                    className={`grid size-7 place-items-center rounded-full text-prose tabular-nums ${
                      isToday ? CHOSEN : inMonth ? 'text-ink' : 'text-muted'
                    }`}
                  >
                    {Number(day.slice(8))}
                  </span>
                  <span
                    lang="zh-Hans"
                    className={`max-w-full truncate text-meta ${inMonth && name && name.is !== 'day' ? 'text-stop-t' : 'text-muted'}`}
                  >
                    {name?.text ?? ''}
                  </span>
                  <span aria-hidden="true" className="flex h-2 gap-0.5">
                    {dots.map((d) => (
                      <Sign
                        key={d.kind}
                        of={d}
                        tone={signTone(
                          d,
                          day,
                          today,
                          entries.every((e) => e.kind !== d.kind || e.done),
                        )}
                      />
                    ))}
                  </span>
                </button>
              )
            })}
          </div>
        ))}
      </div>

      <section aria-label={longDay(chosen)} className="flex flex-col gap-1.5">
        {/* In line with the card under it and the month's name above, at the page's 16. */}
        <h2 className="flex items-center gap-2 text-ui font-medium text-ink">
          {longDay(chosen, today)}
          {chosenLunar && (
            <span lang="zh-Hans" className="font-normal text-muted">
              {chosenLunar}
            </span>
          )}
        </h2>
        {registry.wrapUp && chosen <= today && (
          <div className="overflow-hidden rounded-phone border border-line bg-panel px-3.5">
            <WrapUpOf
              day={chosen}
              wrapUp={registry.wrapUp}
              named
              sign={hasNote && <Sign of={NOTED} />}
            />
          </div>
        )}
        <CalendarFailed sources={results} />
        <DayList
          parts={parts}
          today={today}
          isReading={results.some((r) => r.isPending)}
          failed={results.some((r) => r.isError)}
        />
      </section>
    </div>
  )
}

/** The chosen day's things, as a card of rows: the kind's sign in the month, then what it is. */
function DayList({
  parts,
  today,
  isReading,
  failed,
}: {
  parts: ReturnType<typeof dayParts>
  today: string
  isReading: boolean
  failed: boolean
}) {
  const projects = useEveryProject()
  const rows = [
    ...parts.meetings,
    ...parts.due,
    ...parts.followUps,
    ...parts.reminders,
    ...parts.birthdays,
    // Last, as in the desk's day: what is set for the day comes before what is meant for it.
    ...parts.planned,
  ]
  if (rows.length === 0 && isReading) return <Waiting />
  if (rows.length === 0 && failed) return null
  if (rows.length === 0) return <p className="text-prose text-muted">Nothing on this day.</p>
  return (
    <ul className="overflow-hidden rounded-phone border border-line bg-panel py-1">
      {rows.map((e) => {
        const project = e.projectId ? projects.data?.find((p) => p.id === e.projectId) : undefined
        // As the month has it, so the list says what each sign is; what has none leaves its place.
        const sign = DOTS.find((d) => d.kind === e.kind)
        return (
          <li key={e.key}>
            <Opens entry={e} className="flex min-h-14 items-center gap-3 px-3.5 py-2">
              <span aria-hidden="true" className="w-2 shrink-0">
                {sign && <Sign of={sign} tone={signTone(sign, e.day, today, e.done)} />}
              </span>
              {/* Due and Reminder share a colour; their marks tell them apart. */}
              <EntryIcon entry={e} />
              <span className="flex w-18 shrink-0 flex-col font-mono text-ui">
                {e.kind === 'occurrence' ? (
                  <>
                    <span className="text-meeting-t">{e.time}</span>
                    {e.endTime && <span className="text-muted">{e.endTime}</span>}
                  </>
                ) : (
                  <span className="font-sans text-muted">
                    {e.kind === 'due'
                      ? 'Due'
                      : e.kind === 'follow-up'
                        ? (e.step ?? 'Follow up')
                        : e.kind === 'reminder'
                          ? 'Reminder'
                          : e.kind === 'planned'
                            ? 'Planned'
                            : 'Birthday'}
                  </span>
                )}
              </span>
              <span className="flex min-w-0 flex-1 flex-col">
                <span
                  className={`truncate text-row ${e.done ? 'text-muted line-through' : 'text-ink'}`}
                >
                  {e.title}
                </span>
                {e.kind === 'occurrence' && e.joinUrl && (
                  <span className="flex items-center gap-1.5 text-row-sub text-muted">
                    <JoinIcon size={14} aria-hidden="true" />
                    {callName(e.joinUrl)}
                  </span>
                )}
                <EntryPeople entry={e} className="pt-0.5" />
              </span>
              {project && <ProjectSquare project={project} />}
            </Opens>
          </li>
        )
      })}
    </ul>
  )
}

/** A day's row's mark, as the desk's calendar has it on the line. */
function EntryIcon({ entry: e }: { entry: Placed }) {
  const Icon =
    e.kind === 'occurrence'
      ? e.repeats
        ? RepeatIcon
        : KIND_ICON.meeting
      : e.kind === 'due'
        ? e.done
          ? DoneIcon
          : FlagIcon
        : e.kind === 'follow-up'
          ? KIND_ICON.communication
          : e.kind === 'reminder'
            ? RemindIcon
            : e.kind === 'planned'
              ? ToDoIcon
              : CakeIcon
  return <Icon size={16} aria-hidden="true" className="shrink-0 text-muted" />
}

/**
 * Where a day's row goes: a meeting to its page, where Join is; the rest into the sheet
 * over the page where their kind has a narrow page, else to their page.
 */
function Opens({
  entry: e,
  className,
  children,
}: {
  entry: Placed
  className: string
  children: ReactNode
}) {
  const registry = useRegistry()
  const show = useInspector().show
  const narrow = e.kind !== 'occurrence' && Boolean(registry.relationFor(e.type).Narrow)
  return (
    <Link
      to={e.to}
      data-day-entry={e.kind}
      className={className}
      onClick={(event) => {
        if (!narrow) return
        event.preventDefault()
        show({ type: e.type, id: e.id })
      }}
    >
      {children}
    </Link>
  )
}
