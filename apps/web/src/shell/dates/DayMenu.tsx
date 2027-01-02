import { addDays } from '@ctws/core/day'
import { parseDay, whyNotADay } from '@ctws/core'
import { useEffect, useId, useRef, useState, type ReactNode, type RefObject } from 'react'
import { createPortal } from 'react-dom'
import { useComposing } from '../../platform/keyboard/composition'
import { nextMonday, shortDay } from '../../platform/time/dates'
import { boxed, decision } from '../../platform/ui/formStyles'
import { AlertIcon, EditIcon, ExpandIcon } from '../../platform/ui/icons'
import { LAYER } from '../../platform/ui/layers'
import { giveBack } from '../../platform/ui/opener'
import { usePhone } from '../../platform/ui/phone'
import { PhoneCover } from '../../platform/ui/PhoneCover'
import { TYPE_A_DAY } from './DayField'
import { DayGrid, monthOf } from './grids'
import { TimeField } from './TimeField'
import { useUnder } from '../../platform/ui/useUnder'

/** What a day is set to: the day, and its time of day where the field has one. */
export type DayAndTime = { day: string; time: string | null }

/**
 * A day to come read as words, changed where it is read: pressed, it opens the calendar with a box to type a
 * day in, the days most often meant, and Clear. A day picked is given at once. With `time`, the day's
 * time of day is set under it. Closed by a press outside, what was typed counts, as in any field;
 * by Esc it does not. Words that are no day keep it open, to say so, until the next press outside.
 * Tab out of it closes it as such a press does.
 */
export function DayMenu({
  name,
  value,
  time,
  today,
  inRow = false,
  startOpen = false,
  clearable = true,
  onClose,
  onChange,
  means,
  chip,
  children,
}: {
  /** What the day is: "Due". */
  name: string
  /** What it is for, in a line at the head of the calendar. */
  means?: string
  /** The look of a chip that says the name itself; else it is a value under its field's name. */
  chip?: string
  value: string | null
  /** The time it is set for, null for none of its own; left out where the field has no time. */
  time?: string | null
  today: string
  /**
   * In a list's row: its panel is drawn over the page and not in the row, and on a desk, where the
   * rows are one tab stop each, Tab passes it by.
   */
  inRow?: boolean
  /** Asked for from elsewhere (a row's "…"): open as it comes. */
  startOpen?: boolean
  /** False for a day there must be: a meeting's. */
  clearable?: boolean
  /** Its calendar was closed, with a day or without. */
  onClose?: () => void
  onChange: (next: DayAndTime | null) => void
  /** The day as it reads, or what stands in for one. */
  children: ReactNode
}) {
  const [open, setOpen] = useState(startOpen)
  const box = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const phone = usePhone()
  // What a press outside does with what was typed, which the open menu holds: whether it may close.
  const leave = useRef<() => boolean>(() => true)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (box.current?.contains(e.target as Node)) return
      if ((e.target as Element).closest('[data-day-menu]')) return
      if (!leave.current()) return
      setOpen(false)
      // The press takes the focus off the page once it is told.
      if (phone) setTimeout(() => giveBack(trigger.current))
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open, phone])
  useEffect(() => {
    if (!open) return
    // Only Tab leaves it: a press is heard above, and Safari gives a pressed button no focus.
    let isTab = false
    let isTimeTold = false
    const onKey = (e: KeyboardEvent) => (isTab = e.key === 'Tab')
    const onPress = () => (isTab = false)
    const onFocus = (e: FocusEvent) => {
      const to = e.target as HTMLElement
      if (!isTab || to.closest('[data-day-menu]')) return
      if (box.current?.contains(to) || to.contains(box.current)) return
      const from = e.relatedTarget as HTMLElement | null
      // What it could not read is said in its box, once; the next Tab lets it go.
      if (!isTimeTold && from?.matches('[data-day-menu] [data-unread]')) {
        isTimeTold = true
        return from.focus()
      }
      isTab = false
      if (!leave.current())
        return document.querySelector<HTMLElement>('[data-day-menu] input')?.focus()
      setOpen(false)
      // A day given puts the focus back on the button; Tab had moved on from there.
      to.focus()
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPress, true)
    document.addEventListener('focusin', onFocus)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPress, true)
      document.removeEventListener('focusin', onFocus)
    }
  }, [open])
  const close = () => {
    setOpen(false)
    trigger.current?.focus()
  }
  const wasOpen = useRef(open)
  useEffect(() => {
    if (wasOpen.current && !open) onClose?.()
    wasOpen.current = open
  }, [open, onClose])
  const panel = (
    <>
      <PhoneCover
        onPress={() => {
          leave.current()
          setOpen(false)
          // Once the panel has gone, and the focus with it.
          setTimeout(() => giveBack(trigger.current))
        }}
      />
      <Menu
        name={name}
        means={means}
        value={value}
        time={time}
        today={today}
        clearable={clearable}
        leave={leave}
        at={trigger}
        onDone={(next) => {
          if (next !== undefined) onChange(next)
          close()
        }}
      />
    </>
  )
  return (
    <div
      ref={box}
      className={`relative min-w-0 ${chip ? '' : inRow ? '-mx-1.5' : '-mx-1.5 flex-1'}`}
      data-calendar-open={open || undefined}
      onKeyDown={(e) => {
        if (e.key !== 'Escape' || !open) return
        // The calendar alone: the pane around it stays.
        e.preventDefault()
        e.stopPropagation()
        close()
      }}
    >
      <button
        ref={trigger}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        {...(inRow && !phone && { tabIndex: -1 })}
        onClick={() => setOpen(!open)}
        className={
          chip ??
          `group/day flex min-h-8 ${inRow ? 'max-w-full' : 'w-full'} items-center gap-2 rounded-control px-1.5 text-left text-ui text-ink hover:bg-hover max-lg:tap ${open ? 'bg-hover' : ''}`
        }
      >
        {!chip && <span className="sr-only">{name}: </span>}
        {children}
        {!chip && !inRow && value !== null && (
          <EditIcon size={14} aria-hidden="true" className="ml-auto shrink-0 text-muted" />
        )}
        {!chip && inRow && (
          <ExpandIcon
            size={12}
            aria-hidden="true"
            className={`shrink-0 text-muted ${
              open
                ? ''
                : 'opacity-0 group-hover/day:opacity-100 group-focus-visible/day:opacity-100 [@media(hover:none)]:opacity-100'
            }`}
          />
        )}
      </button>
      {open && (inRow ? createPortal(panel, document.body) : panel)}
    </div>
  )
}

function Menu({
  name,
  means,
  value,
  time,
  today,
  clearable,
  leave,
  at,
  onDone,
}: {
  name: string
  means: string | undefined
  value: string | null
  time: string | null | undefined
  today: string
  clearable: boolean
  leave: { current: () => boolean }
  /** The button it opens under. */
  at: RefObject<HTMLElement | null>
  /** Closes it, with what it was set to; nothing for no change. */
  onDone: (next?: DayAndTime | null) => void
}) {
  const popover = useUnder<HTMLDivElement>(at, true, { side: 'left' })
  const composing = useComposing()
  const [month, setMonth] = useState(monthOf(value ?? today))
  const said = value ? shortDay(value, today) : ''
  const [text, setText] = useState(said)
  const [refused, setRefused] = useState(false)
  const [clock, setClock] = useState(time ?? '')
  const why = useId()

  // Focused here rather than with autoFocus, which comes before the popover is in its place.
  const box = useRef<HTMLInputElement>(null)
  useEffect(() => {
    box.current?.focus({ preventScroll: true })
  }, [])

  /** Whether the time box holds no time; it says so once left. */
  const badTime = () => popover.current?.querySelector('[data-unread]') != null
  const given = (day: string): DayAndTime | undefined =>
    day === value && clock === (time ?? '') ? undefined : { day, time: clock || null }
  /** What the box says: the day it holds if it was not changed, null when it is no day. */
  const typed = (): string | null =>
    text.trim() === said ? value : parseDay(text.trim(), today, 'coming')
  const pick = (day: string) => {
    if (!badTime()) onDone(given(day))
  }
  const read = () => {
    if (text.trim() === '') return onDone(value === null || !clearable ? undefined : null)
    const day = typed()
    if (day === null) return setRefused(true)
    pick(day)
  }
  leave.current = () => {
    const day = typed()
    if (badTime() && !popover.current?.querySelector('[data-unread][aria-invalid]')) {
      ;(document.activeElement as HTMLElement | null)?.blur()
      return false
    }
    if (day) onDone(given(day))
    // Words that are no day are said to be none, once; the next press lets them go.
    if (day || refused || text.trim() === '') return true
    setRefused(true)
    return false
  }

  return (
    <div
      ref={popover}
      role="dialog"
      aria-label={name}
      data-day-menu
      className={`fixed top-0 left-0 ${LAYER.menu} max-h-(--room) overflow-y-auto w-72 rounded-container bg-float p-2.5 shadow-float max-lg:w-[21.5rem]`}
    >
      {means && (
        <div className="mb-2">
          <p className="text-ui font-medium text-ink">{name}</p>
          <p className="text-meta text-muted">{means}</p>
        </div>
      )}
      <input
        ref={box}
        value={text}
        aria-label={`${name}, typed`}
        data-reads={name}
        aria-invalid={refused || undefined}
        aria-describedby={refused ? why : undefined}
        placeholder={TYPE_A_DAY}
        onFocus={(e) => e.target.select()}
        onChange={(e) => {
          setText(e.target.value)
          setRefused(false)
          const day = parseDay(e.target.value.trim(), today, 'coming')
          if (day) setMonth(monthOf(day))
        }}
        {...composing.bind}
        onKeyDown={(e) => {
          if (e.key !== 'Enter' || composing.composingNow(e)) return
          e.preventDefault()
          read()
        }}
        className={`w-full ${boxed}`}
      />
      {refused && (
        <p id={why} role="alert" className="mt-1 flex items-start gap-1 text-meta text-stop-t">
          <AlertIcon size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
          {whyNotADay(text.trim(), today, 'coming')}
        </p>
      )}
      <div className="my-2 flex gap-1 max-lg:mb-4">
        {(
          [
            ['Today', 'today', today],
            ['Tomorrow', 'tomorrow', addDays(today, 1)],
            ['Mon', 'next Monday', nextMonday(today)],
          ] as const
        ).map(([shown, full, day]) => (
          <button
            key={shown}
            type="button"
            aria-label={`${name} ${full}`}
            onClick={() => pick(day)}
            className={decision}
          >
            {shown}
          </button>
        ))}
        {value && clearable && (
          <button
            type="button"
            aria-label={`Clear ${name.charAt(0).toLowerCase()}${name.slice(1)}`}
            onClick={() => onDone(null)}
            className={`${decision} ml-auto border-transparent text-muted hover:border-transparent`}
          >
            Clear
          </button>
        )}
      </div>
      <DayGrid month={month} setMonth={setMonth} value={value} today={today} onPick={pick} />
      {time !== undefined && (
        <label className="mt-2 flex flex-wrap items-center gap-2 border-t border-line pt-2.5 text-ui text-muted">
          Time
          <TimeField
            label={`${name} time`}
            // A time is a day's: it can be set once there is one, typed or picked.
            disabled={typed() === null}
            value={clock}
            onChange={setClock}
            onKeyDown={(e) => {
              if (e.key !== 'Enter') return
              e.preventDefault()
              read()
            }}
            className={`${boxed} w-30 disabled:opacity-50`}
          />
        </label>
      )}
    </div>
  )
}
