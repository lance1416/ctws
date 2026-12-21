import { BIRTH_YEARS } from '@ctws/contracts'
import { HOUR_BRANCHES, LUNAR_DAYS, LUNAR_MONTHS } from '@ctws/core'
import { radioKeys } from '../../platform/ui/choiceKeys'
import { useCallback, useId, useState, type ReactNode } from 'react'
import { KIND_ICON, NewIcon } from '../../platform/ui/icons'
import { PickOne } from '../../platform/ui/inline'
import { MONTHS } from '../../platform/time/dates'
import { DayGrid, type LunarAt, LunarGrid, monthOf } from './grids'
import { YearBox } from './YearBox'

/** A birthday as the picker holds it: the calendar it was given in, the year if known. */
export type BirthdayPick = {
  calendar: 'solar' | 'lunar'
  year: number | null
  month: number
  day: number
  leapMonth: boolean
  hourBranch: number | null
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Where the year starts when it becomes known: nearer most birth years than this one is. */
const FIRST_YEAR_BACK = 30

/** The latest leap year up to `year`: with no year known, February has its 29th to point at. */
const leapYearTo = (year: number): number =>
  new Date(Date.UTC(year, 1, 29)).getUTCMonth() === 1 ? year : leapYearTo(year - 1)

/**
 * The shared grid with a Solar / Lunar switch that changes the grid itself. What the pick means
 * (its other calendar, the sign, whether it exists) is the server's sentence, given by the caller
 * as `facts`. The year is the calendar's own, in its head: there is no second one to disagree with
 * it, and a day pointed at is a day of the year shown.
 */
export function BirthdayPicker({
  value,
  onChange,
  today,
  facts,
  picked = true,
  onYearRefused,
}: {
  value: BirthdayPick
  /** `day` is true when a day was pointed at, not the calendar or the year changed. */
  onChange: (next: BirthdayPick, day: boolean) => void
  today: string
  /** The server's line about the pick: both calendars, this year's day, or why it cannot be. */
  facts?: ReactNode
  /** False before any day is picked: nothing on the grid is chosen, and nothing is said of it. */
  picked?: boolean
  /** The year's box while it holds a year no birth can have, null once it does not. */
  onYearRefused: (box: HTMLInputElement | null) => void
}) {
  const yearKnown = value.year !== null
  const thisYear = Number(today.slice(0, 4))
  /** A solar month on the grid, in the year it is drawn in: with none known, always the same one. */
  const drawn = (year: number | null, month: number) =>
    `${year ?? (month === 2 ? leapYearTo(thisYear) : thisYear)}-${pad(month)}`
  const solarPick = `${drawn(value.year, value.month)}-${pad(value.day)}`
  const lunarPick: LunarAt = {
    year: value.year ?? thisYear,
    month: `${value.leapMonth ? '闰' : ''}${LUNAR_MONTHS[value.month - 1]}`,
  }
  const [month, setMonth] = useState(
    drawn(
      value.year,
      picked && value.calendar === 'solar' ? value.month : Number(today.slice(5, 7)),
    ),
  )
  const [lunarAt, setLunarAt] = useState<LunarAt>(
    picked && value.calendar === 'lunar' ? lunarPick : { solar: today },
  )
  const [yearRefused, setYearRefused] = useState(false)
  const whyId = useId()
  const refuseYear = useCallback(
    (box: HTMLInputElement | null) => {
      setYearRefused(box !== null)
      onYearRefused(box)
    },
    [onYearRefused],
  )
  const [hourOpen, setHourOpen] = useState(value.hourBranch !== null)
  const year = Number(month.slice(0, 4))
  const monthShown = Number(month.slice(5, 7))
  const showMonth = (next: string) =>
    setMonth(yearKnown ? next : drawn(null, Number(next.slice(5, 7))))

  const set = (patch: Partial<BirthdayPick>, day = false) => onChange({ ...value, ...patch }, day)

  const toCalendar = (calendar: BirthdayPick['calendar']) => {
    if (calendar === value.calendar) return
    set({ calendar, leapMonth: false })
    if (calendar === 'solar')
      setMonth(drawn(value.year, picked ? value.month : Number(today.slice(5, 7))))
    else if (picked) setLunarAt(lunarPick)
    else
      setLunarAt(
        value.year === null
          ? { solar: today }
          : { year: value.year, month: LUNAR_MONTHS[monthShown - 1]! },
      )
  }
  /** The year given or taken away: the calendar stays on its month, and a day picked on its day. */
  const toYear = (year: number | null) => {
    set({ year })
    if (value.calendar === 'solar') setMonth(drawn(year, monthShown))
    else if (year !== null) setLunarAt({ year })
  }
  const yearBox = (year: number) =>
    yearKnown && (
      <YearBox
        year={year}
        thisYear={thisYear}
        onYear={toYear}
        saysWhy={whyId}
        onRefused={refuseYear}
      />
    )
  const yearNote = yearRefused && (
    <p id={whyId} role="alert" className="text-center text-meta text-stop-t max-lg:pt-2">
      Enter a year from {BIRTH_YEARS.min} to {BIRTH_YEARS.max}
    </p>
  )

  return (
    <div className="flex flex-col gap-2.5">
      <div className="flex items-center gap-2">
        <div
          role="radiogroup"
          onKeyDown={radioKeys}
          aria-label="Which calendar"
          className="inline-flex rounded-container bg-hover p-0.5"
        >
          {(['solar', 'lunar'] as const).map((c) => (
            <button
              key={c}
              type="button"
              role="radio"
              aria-checked={value.calendar === c}
              tabIndex={value.calendar === c ? 0 : -1}
              onClick={() => toCalendar(c)}
              className={`h-7 rounded-control px-2.5 text-meta font-medium max-lg:tap ${
                value.calendar === c ? 'bg-panel text-ink ring-1 ring-line' : 'text-muted'
              }`}
            >
              {c === 'solar' ? 'Solar' : 'Lunar'}
            </button>
          ))}
        </div>
        <span aria-hidden="true" className="flex-1" />
        <label className="inline-flex items-center gap-2 text-ui text-ink max-lg:min-h-11">
          <input
            type="checkbox"
            checked={!yearKnown}
            onChange={(e) => toYear(e.target.checked ? null : thisYear - FIRST_YEAR_BACK)}
            className="size-4 accent-ink"
          />
          Year not known
        </label>
      </div>

      {value.calendar === 'solar' ? (
        <DayGrid
          month={month}
          setMonth={showMonth}
          title={
            <span className="flex items-center gap-3">
              <PickOne
                label="Month"
                value={String(monthShown)}
                choices={MONTHS.map((name, i) => ({ value: String(i + 1), label: name }))}
                onPick={(next) => setMonth(drawn(yearKnown ? year : null, Number(next)))}
              />
              {yearBox(year)}
            </span>
          }
          note={yearNote}
          years={BIRTH_YEARS}
          value={picked ? solarPick : null}
          today={today}
          onPick={(day) => {
            const [y, m, d] = day.split('-').map(Number) as [number, number, number]
            set({ month: m, day: d, ...(yearKnown ? { year: y } : {}) }, true)
            showMonth(monthOf(day))
          }}
          accent="bg-person"
        />
      ) : (
        <LunarGrid
          at={lunarAt}
          setAt={setLunarAt}
          title={(shown) => (
            <span className="flex items-center gap-3">
              <PickOne
                label="Month"
                value={shown.month}
                choices={shown.months.map((name) => ({ value: name, label: name }))}
                onPick={(next) => setLunarAt({ year: shown.year, month: next })}
              />
              {yearBox(shown.year)}
            </span>
          )}
          note={yearNote}
          years={BIRTH_YEARS}
          chosen={picked ? value : null}
          today={today}
          onPick={({ year: y, ...day }) => set({ ...day, ...(yearKnown ? { year: y } : {}) }, true)}
          accent="bg-person"
        />
      )}

      {picked && (
        <div className="grid grid-cols-[16px_6.5rem_minmax(0,1fr)] items-center gap-x-2.5 gap-y-1.5 rounded-control bg-person-bg px-2.5 py-2 text-ui">
          <KIND_ICON.person size={16} aria-hidden="true" className="text-person-t" />
          <span className="text-meta text-muted">Every year on</span>
          <span className="font-medium text-person-t">
            {value.calendar === 'lunar'
              ? `${value.leapMonth ? '闰' : ''}${LUNAR_MONTHS[value.month - 1]}${LUNAR_DAYS[value.day - 1]}`
              : `${MONTHS[value.month - 1]} ${value.day}`}
          </span>
          {facts}
        </div>
      )}

      <div className="flex items-center gap-3">
        {hourOpen ? (
          <PickOne
            label="时辰"
            value={value.hourBranch === null ? null : String(value.hourBranch)}
            choices={[
              { value: null, label: '时辰 — not known' },
              ...HOUR_BRANCHES.map((name, i) => ({ value: String(i), label: name })),
            ]}
            onPick={(next) => set({ hourBranch: next === null ? null : Number(next) })}
          />
        ) : (
          <button
            type="button"
            onClick={() => setHourOpen(true)}
            className="inline-flex items-center gap-1.5 text-meta font-medium text-muted hover:text-ink max-lg:tap"
          >
            <NewIcon size={14} aria-hidden="true" />
            Hour
          </button>
        )}
      </div>
    </div>
  )
}
