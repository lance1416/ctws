import { addDays, daysInMonth, LUNAR_MONTHS } from '@ctws/core'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { type ReactNode, useLayoutEffect, useRef } from 'react'
import { ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { BackIcon, ForwardIcon } from '../../platform/ui/icons'
import { MONTHS } from '../../platform/time/dates'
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
  accent,
  label,
  onPick,
}: {
  big: string
  small?: string | undefined
  selected: boolean
  today: boolean
  out?: boolean
  /** Before the first day that can be picked: faded, and not pickable. */
  gone?: boolean
  accent: string
  label: string
  onPick: () => void
}) {
  return (
    <button
      type="button"
      onClick={onPick}
      disabled={gone}
      aria-label={label}
      aria-pressed={selected}
      data-cell={label}
      {...(today ? { 'data-today': '' } : {})}
      {...(out ? { 'data-out': '' } : {})}
      className={`flex h-13 flex-col items-center justify-center rounded-control ${
        selected
          ? `${accent} text-on-project`
          : `text-ink hover:bg-hover ${today ? 'shadow-[inset_0_0_0_1.5px_var(--color-line-strong)]' : ''}`
      } ${out || gone ? 'opacity-40' : ''} disabled:hover:bg-transparent`}
    >
      <span className="text-prose">{big}</span>
      <span className={`text-meta tabular-nums ${selected ? 'text-on-project/85' : 'text-muted'}`}>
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
  const cells = () => [...(grid.current?.querySelectorAll<HTMLElement>('[data-cell]') ?? [])]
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
}: {
  title: string
  onPrev: () => void
  onNext: () => void
  prevLabel: string
  nextLabel: string
}) {
  return (
    <div className="flex h-8 items-center">
      <button type="button" onClick={onPrev} aria-label={prevLabel} className={ICON_BUTTON}>
        <BackIcon size={16} aria-hidden="true" />
      </button>
      <span className="flex-1 text-center text-ui font-medium text-ink">{title}</span>
      <button type="button" onClick={onNext} aria-label={nextLabel} className={ICON_BUTTON}>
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
        title={monthTitle(month)}
        onPrev={() => setMonth(addMonths(month, -1))}
        onNext={() => setMonth(addMonths(month, 1))}
        prevLabel="Previous month"
        nextLabel="Next month"
      />
      <WeekdayRow />
      <Cells cols={7}>
        {cells.map((day) => (
          <Cell
            key={day}
            big={String(Number(day.slice(8)))}
            // As the calendar names them: a month's first day by the month, a festival by its name.
            small={lunarSquareName(lunar.data?.days[day], lunar.data?.festivals[day])?.text}
            selected={day === value}
            today={day === today}
            out={monthOf(day) !== month}
            gone={from !== undefined && day < from}
            accent={accent}
            label={day}
            onPick={() => onPick(day)}
          />
        ))}
      </Cells>
    </div>
  )
}

/** The lunar days of `month`'s label window, from the server's names (the client has no tables). */
function useLunarWindow(anchor: string) {
  const from = addDays(anchor, -40)
  const to = addDays(anchor, 40)
  return useQuery({ ...calendarDaysQuery({ from, to }), placeholderData: keepPreviousData })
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
 * A lunar month: the lunar day big, the solar day small; paged by lunar month, a leap
 * month in its own place. Anchored on a solar day, since that is what the page knows.
 */
export function LunarGrid({
  anchor,
  setAnchor,
  value,
  chosen = null,
  today,
  onPick,
  accent = 'bg-person',
}: {
  anchor: string
  setAnchor: (day: string) => void
  /** The chosen day as a solar day, when it is one of the visible month's. */
  value: string | null
  /**
   * The chosen day by its lunar month and day, when there is no solar day for it yet (a birthday
   * whose year is not known): every year's month of that name marks that day.
   */
  chosen?: { month: number; day: number; leapMonth: boolean } | null
  today: string
  onPick: (pick: { solar: string; month: number; day: number; leapMonth: boolean }) => void
  accent?: string
}) {
  const window = useLunarWindow(anchor)
  const found = window.data ? lunarMonthAround(window.data, anchor) : null
  // While the next month's names load, the last month stays drawn with its arrows, so paging on
  // never meets an empty box.
  const last = useRef<ReturnType<typeof lunarMonthAround>>(null)
  if (found) last.current = found
  const month = found ?? last.current
  if (!month)
    return (
      <div className="flex h-56 items-center justify-center text-ui text-muted">
        {window.isError ? 'Couldn’t load the lunar month.' : ''}
      </div>
    )
  const leapMonth = month.name.startsWith('闰')
  const number =
    LUNAR_MONTHS.indexOf(month.name.replace(/^闰/, '') as (typeof LUNAR_MONTHS)[number]) + 1
  const lead = weekdayOf(month.days[0]!.solar)
  return (
    // The first solar day of the month drawn, which may still be the last one while the next
    // loads: a test waits on this, not on where the grid was asked to go.
    <div data-lunar-month={month.days[0]!.solar} className="flex flex-col gap-1">
      <Head
        title={month.name}
        onPrev={() => setAnchor(addDays(month.days[0]!.solar, -1))}
        onNext={() => setAnchor(addDays(month.days.at(-1)!.solar, 1))}
        prevLabel="Previous lunar month"
        nextLabel="Next lunar month"
      />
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
              big={d.name}
              small={small}
              selected={
                d.solar === value ||
                (chosen !== null &&
                  chosen.month === number &&
                  chosen.day === i + 1 &&
                  chosen.leapMonth === leapMonth)
              }
              today={d.solar === today}
              accent={accent}
              label={`${month.name}${d.name}`}
              onPick={() => onPick({ solar: d.solar, month: number, day: i + 1, leapMonth })}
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
              label={`${name} ${year}`}
              onPick={() => onPick(month)}
            />
          )
        })}
      </Cells>
    </div>
  )
}
