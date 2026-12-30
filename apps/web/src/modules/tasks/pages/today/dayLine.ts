import { clockTime } from '@ctws/core/clock'
import { ymd } from '../../../../platform/time/dates'

/** Something on the day's timeline: a meeting with its span, or a deadline at a moment. */
export type TimedItem = {
  key: string
  kind: 'meeting' | 'due'
  title: string
  /** Minutes since midnight on the account's clock; less than 0 for one begun the day before. */
  start: number
  /** A meeting's end, past 24:00 when it runs on into the next day; a deadline has none. */
  end?: number | undefined
  joinUrl?: string | null | undefined
  to?: string | undefined
}

/** One mark on the line, where its thing begins and ends. */
type TimelineNode = {
  key: string
  item: TimedItem
  /** Share of the line, 0 to 1. */
  at: number
  until: number
}

export type DayTimeline = {
  fromHour: number
  toHour: number
  /** The even hours labelled under the line, but one the time of now would touch. */
  ticks: { hour: number; at: number }[]
  /** Where now is on the line; null outside it. Everything before it is past. */
  now: number | null
  /** The open stretch from now to the next timed thing, and how long it is. */
  free: { at: number; until: number; minutes: number } | null
  nodes: TimelineNode[]
}

/** How wide an hour under the line is ("16"), and the time of now there with its margins ("16:14"). */
const HOUR_PX = 15
const NOW_PX = 44
/** How wide the line is taken to be before it is measured. */
export const USUAL_PX = 1100

/**
 * The day's timeline: 08 to 20 by default, reaching out to the hour of anything earlier or later;
 * now, the stretch free until the next timed thing, and the things themselves.
 */
export function dayTimeline(
  items: readonly TimedItem[],
  nowMinutes: number,
  /** How wide the line is drawn, when known: closeness is in its pixels there. */
  widthPx?: number,
): DayTimeline {
  const sorted = [...items].sort((a, b) => a.start - b.start)
  const earliest = Math.min(8 * 60, ...sorted.map((i) => i.start))
  const latest = Math.max(20 * 60, ...sorted.map((i) => i.end ?? i.start))
  const fromHour = Math.max(0, Math.floor(earliest / 60))
  const toHour = Math.min(24, Math.ceil(latest / 60))
  const span = (toHour - fromHour) * 60
  const share = (minutes: number) => Math.min(1, Math.max(0, (minutes - fromHour * 60) / span))

  const ticks: DayTimeline['ticks'] = []
  for (let h = fromHour + (fromHour % 2); h <= toHour; h += 2)
    ticks.push({ hour: h, at: share(h * 60) })
  if (ticks[0]?.hour !== fromHour) ticks.unshift({ hour: fromHour, at: 0 })

  const inside = nowMinutes >= fromHour * 60 && nowMinutes <= toHour * 60
  const now = inside ? share(nowMinutes) : null
  const line = widthPx || USUAL_PX
  /** The first and the last hour stand inside the line's ends, the others on their own middle. */
  const middle = (at: number) => at * line + (at === 0 ? HOUR_PX / 2 : at === 1 ? -HOUR_PX / 2 : 0)
  const touched = (at: number) =>
    now !== null && Math.abs(middle(at) - now * line) < (HOUR_PX + NOW_PX) / 2
  const busy = sorted.some((i) => i.start <= nowMinutes && (i.end ?? i.start) > nowMinutes)
  const next = sorted.find((i) => i.start > nowMinutes)
  const free =
    inside && !busy && next
      ? { at: share(nowMinutes), until: share(next.start), minutes: next.start - nowMinutes }
      : null

  const nodes = sorted.map((item): TimelineNode => ({
    key: item.key,
    item,
    at: share(item.start),
    until: share(item.end ?? item.start),
  }))
  return { fromHour, toHour, ticks: ticks.filter((t) => !touched(t.at)), now, free, nodes }
}

/** "4h 50m free", "50m", "2h". */
export function lengthOf(minutes: number): string {
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return [h > 0 ? `${h}h` : '', m > 0 || h === 0 ? `${m}m` : ''].filter(Boolean).join(' ')
}

/** A moment of the line as a clock says it, one of the day before or after too. */
export const clockOf = (minutes: number): string => {
  const m = ((minutes % 1440) + 1440) % 1440
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
}

/** An instant as minutes from the midnight that began `day`, on the clock of `timeZone`. */
export const minutesInto = (day: string, at: Date, timeZone: string): number => {
  const on = ymd(at, timeZone)
  return minutesOf(clockTime(at, timeZone)) + (on < day ? -1440 : on > day ? 1440 : 0)
}

/** "14:00" as minutes since midnight. */
export const minutesOf = (hhmm: string): number => {
  const [h, m] = hhmm.split(':').map(Number) as [number, number]
  return h * 60 + m
}

/** The lines of names under the day's line. */
const LANES = 3
/** The least room between two names on one line. */
const NAME_GAP_PX = 8

/**
 * Where each name stands under the line: from its mark on, on the first of three lines where it
 * fits; one that would leave the line ends with it. Those with no room are gathered, in `rest`,
 * behind one "+N more" on the last line. Names are given in the order of their marks.
 */
export function placeNames(
  names: readonly { key: string; at: number; width: number }[],
  linePx: number,
  morePx: number,
) {
  const ends = new Array<number>(LANES).fill(-NAME_GAP_PX)
  const placed = new Map<string, { lane: number; left: number; width: number }>()
  const rest: string[] = []
  for (const { key, at, width } of names) {
    const left = Math.max(0, Math.min(at, linePx - width))
    const lane = ends.findIndex((end) => end + NAME_GAP_PX <= left)
    if (lane < 0) rest.push(key)
    else {
      placed.set(key, { lane, left, width })
      ends[lane] = left + width
    }
  }
  const lanes = Math.max(0, ...[...placed.values()].map((p) => p.lane + 1))
  if (rest.length === 0) return { placed, more: null, lanes }
  const first = names.find((n) => n.key === rest[0])!
  const left = Math.max(0, Math.min(first.at, linePx - morePx))
  // "+N more" takes the room of the names it would lie over, which join it.
  for (const [key, p] of placed)
    if (p.lane === LANES - 1 && p.left + p.width + NAME_GAP_PX > left && p.left < left + morePx) {
      placed.delete(key)
      rest.push(key)
    }
  const order = names.map((n) => n.key)
  rest.sort((a, b) => order.indexOf(a) - order.indexOf(b))
  return { placed, more: { left, keys: rest }, lanes: LANES }
}
