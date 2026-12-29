import { addDays, daysInMonth, LUNAR_MONTHS } from '@ctws/core'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type ReactNode, useLayoutEffect, useRef } from 'react'
import { ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { BackIcon, ForwardIcon } from '../../platform/ui/icons'
import { longDay, MONTHS } from '../../platform/time/dates'
import { calendarDaysQuery, lunarWindowQuery } from '../calendar/api'
import { lunarSquareName } from '../calendar/monthGrid'

/** The grid's one week, Monday first, as the calendar page draws it. */
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
/** Monday is 0. */
const weekdayOf = (day: string) => (new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7

const pad = (n: number) => String(n).padStart(2, '0')
export const monthOf = (day: string) => day.slice(0, 7)
export const addMonths = (month: string, n: number): string => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  const d = new Date(Date.UTC(y, m - 1 + n, 1))
  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}`
}
const monthTitle = (month: string) => {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return `${MONTHS[m - 1]} ${y}`
}

/** The cell every grid shares: the big value, the small one under it, the states. */
function Cell({
  big,
  small,
  selected,
  today,
  out = false,
  gone = false,
  chinese = null,
  accent,
  id,
  label,
  onPick,
}: {
  big: string
  small?: string | undefined
  selected: boolean
  today: boolean
  out?: boolean
  /** Outside the days that can be picked: faded, and not pickable. */
  gone?: boolean
  /** Which of its words is a lunar name; the whole of its own name is one where the big is. */
  chinese?: 'big' | 'small' | null
  accent: string
  /** Which one it is, for the grid to find it again. */
  id: string
  /** What it is in full, said after the words it shows. */
  label: string
  onPick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      lang={chinese === 'big' ? 'zh-Hans' : undefined}
      disabled={gone}
      aria-label={label.startsWith(big) ? label : `${small ? `${big} ${small}` : big}, ${label}`}
      aria-pressed={selected}
      data-cell={id}
      {...(today ? { 'data-today': '', 'aria-current': 'date' as const } : {})}
      {...(out ? { 'data-out': '' } : {})}
      className={`flex h-13 flex-col items-center justify-center rounded-control ${
        selected
          ? `${accent} text-on-project`
          : `${out ? 'text-muted' : 'text-ink'} hover:bg-hover ${today ? 'shadow-[inset_0_0_0_1.5px_var(--color-line-strong)]' : ''}`
      } ${gone ? 'opacity-40' : ''} disabled:hover:bg-transparent`}
    >
      <span className="text-prose">{big}</span>
      <span
        lang={chinese === 'small' ? 'zh-Hans' : undefined}
        className={`text-meta tabular-nums ${selected ? 'text-on-project' : 'text-muted'}`}
      >
        {small ?? ' '}
      </span>
    </button>
  )
}

/** The key a press moves the focus by, in a grid `cols` wide. */
const STEP: Record<string, (cols: number) => number> = {
  ArrowLeft: () => -1,
  ArrowRight: () => 1,
  ArrowUp: (cols) => -cols,
  ArrowDown: (cols) => cols,
}

/**
 * The cells, one Tab stop for all of them, as the calendar's grid: the stop is
 * the cell last in hand, else the chosen one, else today, else the first of the month; the arrows
 * go from cell to cell, Home and End to the first and the last. Tab leaves the grid in one press.
 */
function Cells({ cols, children }: { cols: number; children: ReactNode }) {
  const grid = useRef<HTMLDivElement>(null)
  const held = useRef<string | null>(null)
  const cells = () => [
    ...(grid.current?.querySelectorAll<HTMLElement>('[data-cell]:enabled') ?? []),
  ]
  useLayoutEffect(() => {
    const all = cells()
    const stop =
      all.find((c) => c.dataset.cell === held.current) ??
      all.find((c) => c.getAttribute('aria-pressed') === 'true') ??
      all.find((c) => c.hasAttribute('data-today')) ??
      all.find((c) => !c.hasAttribute('data-out')) ??
      all[0]
    for (const c of all) c.tabIndex = c === stop ? 0 : -1
  })
  return (
    <div
      ref={grid}
      className={`grid gap-0.5 ${cols === 4 ? 'grid-cols-4' : 'grid-cols-7'}`}
      onFocus={(e) => {
        const at = e.target instanceof HTMLElement ? e.target.dataset.cell : undefined
        if (!at) return
        held.current = at
        for (const c of cells()) c.tabIndex = c === e.target ? 0 : -1
      }}
      onKeyDown={(e) => {
        const all = cells()
        const now = all.indexOf(e.target as HTMLElement)
        if (now === -1) return
        const step = STEP[e.key]
        const next =
          e.key === 'Home' ? 0 : e.key === 'End' ? all.length - 1 : step ? now + step(cols) : null
        if (next === null) return
        e.preventDefault()
        all[Math.min(Math.max(next, 0), all.length - 1)]?.focus()
      }}
    >
      {children}
    </div>
  )
}

function Head({
  title,
  onPrev,
  onNext,
  prevLabel,
  nextLabel,
  atFirst = false,
  atLast = false,
}: {
  title: ReactNode
  onPrev: () => void
  onNext: () => void
  /** Nothing further that way: its arrow is off. */
  atFirst?: boolean
  atLast?: boolean
  prevLabel: string
  nextLabel: string
}) {
  return (
    <div className="flex h-8 items-center">
      <button
        type="button"
        onClick={onPrev}
        disabled={atFirst}
        aria-label={prevLabel}
        className={ICON_BUTTON}
      >
        <BackIcon size={16} aria-hidden="true" />
      </button>
      <span className="flex flex-1 items-center justify-center text-ui font-medium text-ink">
        {title}
      </span>
      <button
        type="button"
        onClick={onNext}
        disabled={atLast}
        aria-label={nextLabel}
        className={ICON_BUTTON}
      >
        <ForwardIcon size={16} aria-hidden="true" />
      </button>
    </div>
  )
}

function WeekdayRow() {
  return (
    <div className="grid grid-cols-7 gap-0.5">
      {WEEKDAYS.map((d) => (
        <span key={d} className="py-1 text-center text-meta font-medium text-muted">
          {d}
        </span>
      ))}
    </div>
  )
}

/** The first and last year a grid goes to. */
type Years = { min: number; max: number }

/**
 * A solar month: the solar day big, its lunar name small, as on the calendar page. The
 * month shown is the caller's state, so the field can open on the chosen day.
 */
export function DayGrid({
  month,
  setMonth,
  value,
  today,
  onPick,
  accent = 'bg-task',
  from,
  title,
  note,
  years,
}: {
  month: string
  setMonth: (m: string) => void
  value: string | null
  today: string
  onPick: (day: string) => void
  /** The fill of the chosen day: the kind's colour where the field belongs to a kind. */
  accent?: string
  /** The first day that can be picked; the days before it are faded. */
  from?: string
  /** What heads the grid instead of the month's name: a birthday's month and year are chosen there. */
  title?: ReactNode
  /** A line under the head. */
  note?: ReactNode
  /** The years it stays in; without them it has no end. */
  years?: Years
}) {
  const first = `${month}-01`
  const lead = weekdayOf(first)
  const start = addDays(first, -lead)
  // Only the weeks that hold one of the month's days: four, five or six rows.
  const [y, m] = month.split('-').map(Number) as [number, number]
  const weeks = Math.ceil((lead + daysInMonth(y, m)) / 7)
  const cells = Array.from({ length: weeks * 7 }, (_, i) => addDays(start, i))
  const lunar = useQuery({
    ...lunarWindowQuery({ from: cells[0]!, to: cells.at(-1)! }),
    placeholderData: keepPreviousData,
  })
  return (
    <div className="flex flex-col gap-1">
      <Head
        title={title ?? monthTitle(month)}
        onPrev={() => setMonth(addMonths(month, -1))}
        onNext={() => setMonth(addMonths(month, 1))}
        prevLabel="Previous month"
        nextLabel="Next month"
        atFirst={years !== undefined && month <= `${years.min}-01`}
        atLast={years !== undefined && month >= `${years.max}-12`}
      />
      {note}
      <WeekdayRow />
      <Cells cols={7}>
        {cells.map((day) => (
          <Cell
            key={day}
            big={String(Number(day.slice(8)))}
            // As the calendar names them: a month's first day by the month, a festival by its name.
            chinese="small"
            small={lunarSquareName(lunar.data?.days[day], lunar.data?.festivals[day])?.text}
            selected={day === value}
            today={day === today}
            out={monthOf(day) !== month}
            gone={
              (from !== undefined && day < from) ||
              (years !== undefined && (day < `${years.min}-01-01` || day > `${years.max}-12-31`))
            }
            accent={accent}
            id={day}
            label={longDay(day, today)}
            onPick={() => onPick(day)}
          />
        ))}
      </Cells>
    </div>
  )
}

/**
 * The lunar year a solar day belongs to, given its lunar month. A lunar year starts in late January
 * or February, so the eleventh and twelfth months run on into the next solar year's first weeks:
 * 十二月三十 of 1944 is 12 February 1945.
 */
export function lunarYearOf(solar: string, lunarMonth: number): number {
  const year = Number(solar.slice(0, 4))
  return lunarMonth >= 11 && Number(solar.slice(5, 7)) <= 3 ? year - 1 : year
}

/** Lunar day names come from the server: the client has no tables. */
const lunarNames = (from: string, to: string) => ({
  ...calendarDaysQuery({ from, to }),
  placeholderData: keepPreviousData,
})

/** A lunar year's days: 正月初一 falls from 21 January to 21 February, and a leap year has 385. */
const lunarYearWindow = (year: number) => {
  const from = `${year}-01-20`
  return { from, to: addDays(from, 369) }
}

/** The months of the lunar year that begins in this window, in order, a leap month in its place. */
export function lunarMonthsOf(days: Record<string, string>): { name: string; start: string }[] {
  const starts = Object.keys(days)
    .sort()
    .filter((d) => days[d]!.endsWith('初一'))
    .map((start) => ({ name: days[start]!.replace(/初一$/, ''), start }))
  const first = starts.findIndex((m) => m.name === LUNAR_MONTHS[0])
  if (first === -1) return []
  const next = starts.findIndex((m, i) => i > first && m.name === LUNAR_MONTHS[0])
  return starts.slice(first, next === -1 ? undefined : next)
}

/** The lunar month `anchor` falls in: its solar days, in order, and its name. */
export function lunarMonthAround(
  days: Record<string, string>,
  anchor: string,
): { name: string; days: { solar: string; name: string }[] } | null {
  const sorted = Object.keys(days).sort()
  const starts = sorted.filter((d) => days[d]!.endsWith('初一'))
  const start = [...starts].reverse().find((d) => d <= anchor)
  if (!start) return null
  const next = starts.find((d) => d > start)
  const end = next ? addDays(next, -1) : null
  if (!end || !sorted.includes(end)) return null
  const name = days[start]!.replace(/初一$/, '')
  const list: { solar: string; name: string }[] = []
  for (let d = start; d <= end; d = addDays(d, 1)) {
    const label = days[d]
    if (!label) return null
    list.push({ solar: d, name: label.replace(name, '') })
  }
  return { name, days: list }
}

/**
 * Where a lunar grid is: the month round a solar day, or a month by its name in a lunar year; with
 * no name, the month it is on, in that year.
 */
export type LunarAt = { solar: string } | { year: number; month?: string }

/**
 * A lunar month: the lunar day big, the solar day small; paged by lunar month, a leap
 * month in its own place.
 */
export function LunarGrid({
  at,
  setAt,
  chosen,
  today,
  onPick,
  accent = 'bg-person',
  title,
  note,
  years,
}: {
  at: LunarAt
  setAt: (at: LunarAt) => void
  /** The chosen day; with no year, every year's month of that name marks it. */
  chosen: { year: number | null; month: number; day: number; leapMonth: boolean } | null
  today: string
  onPick: (pick: { year: number; month: number; day: number; leapMonth: boolean }) => void
  accent?: string
  /** What heads the grid: the month drawn, its lunar year and that year's months. */
  title: (shown: { month: string; year: number; months: string[] }) => ReactNode
  /** A line under the head. */
  note?: ReactNode
  /** The lunar years it stays in. */
  years: Years
}) {
  const asked = 'year' in at ? at : null
  // Stands in for a year not known yet; the query that reads it is off until one is.
  const thisYear = Number(today.slice(0, 4))
  const askedYear = useQuery({
    ...calendarDaysQuery(lunarYearWindow(asked?.year ?? thisYear)),
    enabled: asked !== null,
  })
  const last = useRef<ReturnType<typeof lunarMonthAround>>(null)
  const askedName = asked?.month ?? last.current?.name ?? LUNAR_MONTHS[0]
  const askedMonths = asked && askedYear.data ? lunarMonthsOf(askedYear.data) : []
  // A leap month another year does not have is that year's ordinary month of the same number.
  const plain = askedName.replace(/^闰/, '')
  const anchor =
    'solar' in at
      ? at.solar
      : ((
          askedMonths.find((m) => m.name === askedName) ?? askedMonths.find((m) => m.name === plain)
        )?.start ?? null)
  const window = useQuery({
    ...lunarNames(addDays(anchor ?? today, -40), addDays(anchor ?? today, 40)),
    enabled: anchor !== null,
  })
  const found = anchor && window.data ? lunarMonthAround(window.data, anchor) : null
  // While the next month's names load, the last month stays drawn with its arrows, so paging on
  // never meets an empty box.
  if (found) last.current = found
  const month = found ?? last.current
  const number = month
    ? LUNAR_MONTHS.indexOf(month.name.replace(/^闰/, '') as (typeof LUNAR_MONTHS)[number]) + 1
    : 0
  const shownYear = month ? lunarYearOf(month.days[0]!.solar, number) : null
  const headYear = asked?.year ?? shownYear
  const headDays = useQuery({
    ...calendarDaysQuery(lunarYearWindow(headYear ?? thisYear)),
    enabled: headYear !== null,
  })
  // A month asked for that never came is not answered with the one before it.
  const failed = askedYear.isError || (window.isError && !found)
  if (!month || shownYear === null || headYear === null || failed)
    return (
      <div className="flex h-56 items-center justify-center text-ui text-muted">
        {failed ? 'Couldn’t load the lunar month.' : ''}
      </div>
    )
  const leapMonth = month.name.startsWith('闰')
  const lead = weekdayOf(month.days[0]!.solar)
  const months = headDays.data ? lunarMonthsOf(headDays.data).map((m) => m.name) : [month.name]
  return (
    // The first solar day of the month drawn, which may still be the last one while the next
    // loads: a test waits on this, not on where the grid was asked to go.
    <div
      data-lunar-month={month.days[0]!.solar}
      data-lunar-year={shownYear}
      className="flex flex-col gap-1"
    >
      <Head
        title={title({
          month: asked?.month ?? month.name,
          year: headYear,
          months,
        })}
        onPrev={() => setAt({ solar: addDays(month.days[0]!.solar, -1) })}
        onNext={() => setAt({ solar: addDays(month.days.at(-1)!.solar, 1) })}
        prevLabel="Previous lunar month"
        nextLabel="Next lunar month"
        atFirst={shownYear <= years.min && month.name === LUNAR_MONTHS[0]}
        // The year's last month may be a leap one, so it is asked of the year's own list.
        atLast={shownYear >= years.max && month.name === months.at(-1)}
      />
      {note}
      <WeekdayRow />
      <Cells cols={7}>
        {Array.from({ length: lead }, (_, i) => (
          <span key={`lead-${i}`} />
        ))}
        {month.days.map((d, i) => {
          const solarDay = Number(d.solar.slice(8))
          const small =
            i === 0 || solarDay === 1
              ? `${MONTHS[Number(d.solar.slice(5, 7)) - 1]} ${solarDay}`
              : String(solarDay)
          return (
            <Cell
              key={d.solar}
              chinese="big"
              big={d.name}
              small={small}
              selected={
                chosen !== null &&
                (chosen.year === null || chosen.year === shownYear) &&
                chosen.month === number &&
                chosen.day === i + 1 &&
                chosen.leapMonth === leapMonth
              }
              today={d.solar === today}
              accent={accent}
              id={`${month.name}${d.name}`}
              label={`${month.name}${d.name}`}
              onPick={() => {
                // The grid stays with the day pointed at, whatever month was on its way.
                setAt({ solar: d.solar })
                onPick({ year: shownYear, month: number, day: i + 1, leapMonth })
              }}
            />
          )
        })}
      </Cells>
    </div>
  )
}

/** Twelve months of a year: for a role's start and end, known to the month. */
export function MonthGrid({
  year,
  setYear,
  value,
  today,
  onPick,
  accent = 'bg-task',
}: {
  year: number
  setYear: (y: number) => void
  value: string | null
  today: string
  onPick: (month: string) => void
  accent?: string
}) {
  return (
    <div className="flex flex-col gap-1">
      <Head
        title={String(year)}
        onPrev={() => setYear(year - 1)}
        onNext={() => setYear(year + 1)}
        prevLabel="Previous year"
        nextLabel="Next year"
      />
      <Cells cols={4}>
        {MONTHS.map((name, i) => {
          const month = `${year}-${pad(i + 1)}`
          return (
            <Cell
              key={month}
              big={name}
              selected={month === value}
              today={month === monthOf(today)}
              accent={accent}
              id={`${name} ${year}`}
              label={`${name} ${year}`}
              onPick={() => onPick(month)}
            />
          )
        })}
      </Cells>
    </div>
  )
}
