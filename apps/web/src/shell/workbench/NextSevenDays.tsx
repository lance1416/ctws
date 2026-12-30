import { addDays } from '@ctws/core/day'
import { useContext, useLayoutEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { weekdayOf } from '../../platform/time/dates'
import { Block, BlockFailed } from '../../platform/ui/Block'
import { FlagIcon, GoOnIcon, KIND_ICON, PLACE_ICON, RemindIcon } from '../../platform/ui/icons'
import { KIND_ON_TINT, KIND_TINT } from '../../platform/ui/kinds'
import { useAccountToday } from '../auth'
import type { ShownEntry } from '../contract'
import { AmongContext, OpensBeside } from '../inspector'
import { useRegistry } from '../registry'
import { FixedPlaces } from './fit'

/** What the week shows of the calendar: meetings, deadlines, follow-ups and reminders. */
const SHOWN_KINDS = ['occurrence', 'due', 'follow-up', 'reminder'] as const
/** Chips a day holds, before the rest are counted, where it has no height of its own. */
const PER_DAY = 3
/** A day's name, number and padding, over its chips; a chip with its gap, on one line or two. */
const HEAD_PX = 68
const CHIP_PX = 28
const TALL_CHIP_PX = 42
/** A day this wide has a time and a name on one line. */
const WIDE_PX = 160

/** How big a day's column is, where the block has a height of its own. */
function useDaySize(): [(el: HTMLElement | null) => void, { width: number; height: number }] {
  const fixed = useContext(FixedPlaces)
  const [el, setEl] = useState<HTMLElement | null>(null)
  const [size, setSize] = useState({ width: 0, height: 0 })
  useLayoutEffect(() => {
    if (!el || !fixed || typeof ResizeObserver === 'undefined') return
    const watch = new ResizeObserver(() => {
      const day = el.firstElementChild
      if (day) setSize({ width: day.clientWidth, height: day.clientHeight })
    })
    watch.observe(el)
    return () => watch.disconnect()
  }, [el, fixed])
  return [setEl, fixed ? size : { width: 0, height: 0 }]
}

/** A day's things in the order they are read: meetings by time, then deadlines, follow-ups and reminders. */
const rank = (e: ShownEntry) => SHOWN_KINDS.indexOf(e.kind as (typeof SHOWN_KINDS)[number])
const byDay = (a: ShownEntry, b: ShownEntry) =>
  rank(a) - rank(b) || (a.time ?? '').localeCompare(b.time ?? '') || a.title.localeCompare(b.title)

/**
 * Next seven days: today and the six after, a column each, with what falls on it: all of it where
 * there is the height, and names where there is the room for them. Its head goes to the calendar.
 */
export function NextSevenDays() {
  const today = useAccountToday()
  const range = { from: today, to: addDays(today, 6) }
  const registry = useRegistry()
  const providers = registry.calendar
  // The registry is fixed for the app's life: each provider's hook is called in the same order.
  const results = providers.map((p) => p.useEntries(range))
  const failed = results.find((r) => r.isError)
  // A deadline met is the calendar's to keep, not the week's to do.
  const entries = results.flatMap(({ entries }) =>
    entries.filter((e) => (SHOWN_KINDS as readonly string[]).includes(e.kind) && !e.done),
  )
  const days = Array.from({ length: 7 }, (_, i) => addDays(today, i))
  const [columns, size] = useDaySize()
  const oneLine = size.width >= WIDE_PX
  const room = size.height ? size.height - HEAD_PX : 0
  return (
    <Block
      badge={{ icon: PLACE_ICON.calendar, tint: 'bg-hover text-muted' }}
      title="Next seven days"
      actions={
        <Link
          to="/calendar"
          className="mr-1.5 inline-flex items-center gap-1 text-meta text-muted hover:text-ink max-lg:tap"
        >
          Calendar
          <GoOnIcon size={12} aria-hidden="true" />
        </Link>
      }
    >
      {failed ? (
        <BlockFailed what="week" onRetry={() => results.forEach((r) => r.isError && r.retry())} />
      ) : (
        <AmongContext.Provider
          value={days
            .flatMap((day) => entries.filter((e) => e.day === day).sort(byDay))
            .map(thingOf)}
        >
          <ol
            ref={columns}
            className="grid min-h-0 flex-1 grid-cols-7 gap-1 p-2 max-sm:grid-cols-4 lg:grid-rows-[minmax(0,1fr)]"
          >
            {days.map((day) => {
              const on = entries.filter((e) => e.day === day).sort(byDay)
              const isToday = day === today
              // Names under the times while everything still fits so; else times alone.
              const two = !oneLine && room >= on.length * TALL_CHIP_PX
              const holds = room ? Math.floor(room / (two ? TALL_CHIP_PX : CHIP_PX)) : PER_DAY
              // What is not held takes a line to say so.
              const kept = on.length > holds ? Math.max(0, room ? holds - 1 : holds) : on.length
              return (
                <li
                  key={day}
                  data-week-day={day}
                  className={`taps flex min-w-0 flex-col gap-1.5 overflow-hidden rounded-container px-2 py-2.5 max-sm:px-1 ${isToday ? 'bg-select' : ''}`}
                >
                  <span
                    className={`font-mono text-meta ${isToday ? 'font-medium text-ink' : 'text-muted'}`}
                  >
                    {weekdayOf(day, true)}
                  </span>
                  <span
                    className={`text-prose tabular-nums text-ink ${isToday ? 'font-medium' : ''}`}
                  >
                    {Number(day.slice(8))}
                  </span>
                  {on.slice(0, kept).map((e) => (
                    <Chip
                      key={e.key}
                      entry={e}
                      soon={day <= addDays(today, 1)}
                      named={oneLine ? 'beside' : two ? 'under' : 'not'}
                    />
                  ))}
                  {on.length > kept && (
                    <Link
                      to={`/calendar?day=${day}`}
                      className="px-1.5 text-meta text-muted hover:text-ink max-lg:tap"
                    >{`+${on.length - kept} more`}</Link>
                  )}
                </li>
              )
            })}
          </ol>
        </AmongContext.Provider>
      )}
    </Block>
  )
}

const thingOf = (e: ShownEntry) => ({
  type: e.type,
  id: e.id,
  ...(e.recurrenceId ? { at: e.recurrenceId } : {}),
})

/**
 * One thing on a day: a meeting's time, a deadline's or a reminder's name, or "Follow up", "Answer", "Call back"; with room, the name of
 * the meeting and of who to follow up with, beside or under.
 */
function Chip({
  entry: e,
  soon,
  named,
}: {
  entry: ShownEntry
  soon: boolean
  named: 'beside' | 'under' | 'not'
}) {
  const Mark = e.kind === 'reminder' ? RemindIcon : FlagIcon
  const look =
    e.kind === 'occurrence'
      ? {
          tone: `${KIND_TINT.meeting} ${KIND_ON_TINT.meeting}`,
          icon: <KIND_ICON.meeting size={12} aria-hidden="true" className="shrink-0" />,
          text: e.time ?? e.title,
          name: e.time ? e.title : null,
        }
      : e.kind === 'follow-up'
        ? {
            tone: `${KIND_TINT.communication} ${KIND_ON_TINT.communication}`,
            icon: <KIND_ICON.communication size={12} aria-hidden="true" className="shrink-0" />,
            text: e.step ?? 'Follow up',
            name: e.title,
          }
        : {
            tone: soon ? 'bg-warn-bg text-warn-t' : 'bg-hover text-muted',
            icon: <Mark size={12} aria-hidden="true" className="shrink-0" />,
            text: e.title,
            name: null,
          }
  const name = named === 'not' ? null : look.name
  const under = named === 'under' && name
  // A phone's column is a few letters wide: what stands in it alone takes up to three lines.
  const alone = named === 'not'
  return (
    <OpensBeside
      thing={thingOf(e)}
      to={e.to}
      title={look.name ? `${look.text} ${look.name}` : e.title}
      data-week-entry={e.kind}
      className={`flex min-w-0 shrink-0 items-center gap-1.25 rounded-small px-1.5 text-meta font-medium whitespace-nowrap max-lg:tap ${under ? 'h-9' : alone ? 'h-5.5 max-sm:h-auto max-sm:min-h-5.5 max-sm:py-0.75' : 'h-5.5'} ${look.tone} hover:text-ink`}
    >
      {!alone && look.icon}
      {alone ? (
        <span className="truncate max-sm:line-clamp-3 max-sm:wrap-break-word max-sm:whitespace-normal">
          <span className="mr-1.25 inline-flex align-[-2px]">{look.icon}</span>
          {look.text}
        </span>
      ) : under ? (
        <span className="flex min-w-0 flex-col text-left leading-4">
          <span className="truncate">{look.text}</span>
          <span className="truncate">{name}</span>
        </span>
      ) : (
        <span className="truncate">
          {look.text}
          {name && ` ${name}`}
        </span>
      )}
    </OpensBeside>
  )
}
