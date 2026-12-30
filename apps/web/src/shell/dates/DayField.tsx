import { parseDay, parseMonth, type Toward, whyNotADay } from '@ctws/core'
import { useId, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import { useComposing } from '../../platform/keyboard/composition'
import { ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { boxed } from '../../platform/ui/formStyles'
import { AlertIcon, CloseIcon, PLACE_ICON } from '../../platform/ui/icons'
import { LAYER } from '../../platform/ui/layers'
import { PhoneCover } from '../../platform/ui/PhoneCover'
import { MONTHS } from '../../platform/time/dates'
import { DayGrid, MonthGrid, monthOf } from './grids'
import { useUnder } from '../../platform/ui/useUnder'

/** In an empty box with its calendar open: never a day, which would look set. */
export const TYPE_A_DAY = 'Type a day, or choose one'

/** How a chosen day reads once the field is left: "Oct 29", with the year when it is not this one. */
function sayDay(day: string, today: string): string {
  const [y, m, d] = day.split('-').map(Number) as [number, number, number]
  const word = `${MONTHS[m - 1]} ${d}`
  return y === Number(today.slice(0, 4)) ? word : `${word}, ${y}`
}

/** "Mar 2023". */
function sayMonth(month: string): string {
  const [y, m] = month.split('-').map(Number) as [number, number]
  return `${MONTHS[m - 1]} ${y}`
}

/**
 * The one date field: type a day any way ("Oct 29", "29/10", "tomorrow", "fri") and it
 * is read when the field is left, or open the grid and point. `month` mode takes a year and month
 * only, for a role's start and end. A typed value that is not a date stays in the box and says so.
 */
export function DayField({
  value,
  onChange,
  today,
  label,
  id,
  toward,
  mode = 'day',
  placeholder,
  accent,
  means,
  className = '',
  clearable = true,
  bare = false,
  onRefusal,
}: {
  value: string | null
  onChange: (next: string | null) => void
  today: string
  /** The field's name for assistive technology, and the grid's. */
  label: string
  id?: string
  /** Which "Oct 29" or "fri" is meant: of what has happened, the latest there was. */
  toward: Toward
  mode?: 'day' | 'month'
  placeholder?: string
  /** The fill of the chosen day in the grid. */
  accent?: string
  /** What the day is for, in a line over its calendar. */
  means?: string
  className?: string
  clearable?: boolean
  /**
   * A cell in a table of them (a role's From and To): just the box, its calendar
   * opened by a click in it or ↓, so a narrow column shows the whole month.
   */
  bare?: boolean
  /**
   * Where a refusal is said instead of under the field, for a row the field must not grow (the
   * capture box): the reason, or null once it is read.
   */
  onRefusal?: (reason: string | null) => void
}) {
  const composing = useComposing()
  const why = useId()
  const say = (v: string | null) =>
    v === null ? '' : mode === 'month' ? sayMonth(v) : sayDay(v, today)
  const [text, setText] = useState(() => say(value))
  const [refused, setRefusedTo] = useState(false)
  const typedNow = text.trim()
  // Why it was not read: the day that does not exist, named; never "I".
  const reason =
    mode === 'month' ? 'Not a month. Try Mar 2023 or 03/2023.' : whyNotADay(typedNow, today, toward)
  const setRefused = (next: boolean) => {
    setRefusedTo(next)
    onRefusal?.(next ? reason : null)
  }
  const [open, setOpen] = useState(false)
  const [shown, setShown] = useState(() => (value ?? today).slice(0, mode === 'month' ? 4 : 7))
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const calendar = useUnder<HTMLDivElement>(box, open, { side: 'left' })

  // A value changed from outside (a named-day button, a reset) is said again.
  useEffect(() => {
    setText(say(value))
    setRefused(false)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `say` is derived from props already listed.
  }, [value, today, mode])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    // Safari gives a pressed button no focus: Esc then comes from what is around the field.
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape' && !box.current?.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey, true)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const parse = (typed: string) =>
    mode === 'month' ? parseMonth(typed, today, toward) : parseDay(typed, today, toward)
  const read = () => {
    const typed = text.trim()
    // The day it holds, in the field's own words, is not news. Read again it could be another
    // day: "Dec 15" is written without its year, and once past would come back as next year's.
    if (typed === say(value)) {
      setRefused(false)
      return
    }
    if (typed === '') {
      setRefused(false)
      if (value !== null) onChange(null)
      return
    }
    const parsed = parse(typed)
    if (parsed === null) {
      setRefused(true)
      return
    }
    setRefused(false)
    setText(say(parsed))
    if (parsed !== value) onChange(parsed)
  }
  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (composing.composingNow(e)) return
    if (e.key === 'Enter') {
      e.preventDefault()
      read()
      setOpen(false)
    } else if (e.key === 'ArrowDown' && !open) {
      e.preventDefault()
      setOpen(true)
    } else if (e.key === 'Tab' && text.trim() !== say(value)) {
      // Typed, the day needs no pointing at: Tab goes on. With nothing typed it goes into the calendar.
      setOpen(false)
    }
  }
  const pick = (next: string) => {
    onChange(next)
    setOpen(false)
  }

  return (
    <div
      ref={box}
      className={`relative ${className}`}
      // Marked, so a dialog around it leaves Esc to it.
      data-calendar-open={open || undefined}
      onBlur={(e) => {
        // Gone to another field. Safari gives a pressed button's focus to what is around it.
        const to = e.relatedTarget
        if (to && !e.currentTarget.contains(to) && !to.contains(e.currentTarget)) setOpen(false)
      }}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        // The calendar alone: the edit or the pane around it stays.
        e.preventDefault()
        e.stopPropagation()
        setOpen(false)
        if (calendar.current?.contains(e.target as Node)) input.current?.focus()
      }}
    >
      <div
        data-field
        className={`flex items-center gap-1 pr-1 ${boxed} ${refused ? 'border-stop' : ''}`}
      >
        <input
          ref={input}
          id={id}
          value={text}
          onChange={(e) => {
            setText(e.target.value)
            const typed = parse(e.target.value.trim())
            if (typed) setShown(typed.slice(0, mode === 'month' ? 4 : 7))
          }}
          onBlur={read}
          {...composing.bind}
          onKeyDown={onKeyDown}
          onFocus={() => {
            if (value) setShown(value.slice(0, mode === 'month' ? 4 : 7))
          }}
          onClick={bare ? () => setOpen(true) : undefined}
          aria-label={label}
          data-reads={label.replace(/, day$/, '')}
          aria-invalid={refused || undefined}
          aria-describedby={refused ? why : undefined}
          placeholder={
            placeholder ?? (mode === 'month' ? 'Month' : open ? TYPE_A_DAY : 'Add a day')
          }
          className="min-w-0 flex-1 self-stretch bg-transparent placeholder:text-muted max-lg:-my-px"
        />
        {!bare && clearable && value !== null && (
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label={`Clear ${label.toLocaleLowerCase()}`}
            className={`${ICON_BUTTON} size-6`}
          >
            <CloseIcon size={14} aria-hidden="true" />
          </button>
        )}
        {!bare && (
          <button
            type="button"
            onClick={() => setOpen(!open)}
            aria-label={open ? 'Close the calendar' : 'Open the calendar'}
            aria-expanded={open}
            className={`${ICON_BUTTON} size-6`}
          >
            <PLACE_ICON.calendar size={14} aria-hidden="true" />
          </button>
        )}
      </div>
      {/* Said where the row says it; the box is described by it all the same. */}
      {refused && onRefusal && (
        <span id={why} hidden>
          {reason}
        </span>
      )}
      {refused && !onRefusal && (
        <p id={why} role="alert" className="mt-1 flex items-start gap-1 text-meta text-stop-t">
          <AlertIcon size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
          {reason}
        </p>
      )}
      {open && (
        <PhoneCover
          onPress={() => {
            setOpen(false)
            // What is typed is read as the box is left, as by any press elsewhere.
            input.current?.blur()
          }}
        />
      )}
      {open && (
        <div
          ref={calendar}
          className={`fixed top-0 left-0 ${LAYER.menu} max-h-(--room) overflow-y-auto w-80 rounded-container bg-float p-2 shadow-float`}
        >
          {means && <p className="mb-2 px-1 text-meta text-muted">{means}</p>}
          {mode === 'month' ? (
            <MonthGrid
              year={Number(shown.slice(0, 4))}
              setYear={(y) => setShown(String(y))}
              value={value}
              today={today}
              onPick={pick}
              {...(accent ? { accent } : {})}
            />
          ) : (
            <DayGrid
              month={shown.length === 7 ? shown : monthOf(today)}
              setMonth={setShown}
              value={value}
              today={today}
              onPick={pick}
              {...(accent ? { accent } : {})}
            />
          )}
        </div>
      )}
    </div>
  )
}
