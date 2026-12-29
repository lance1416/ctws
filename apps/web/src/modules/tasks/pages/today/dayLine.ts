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

/** One mark on the line: an item, or several close together drawn as one node with a count. */
type TimelineNode = {
  key: string
  items: TimedItem[]
  /** Share of the line, 0 to 1. */
  at: number
  until: number
  /** Where the next node's mark or words start, so this one's words stop short of it. */
  room: number
  /**
   * Where its words start when they stand before its mark, one too near the end of the line for
   * them to follow it. Null when they follow, as the others' do.
   */
  before: number | null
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

/** Items closer than this start as one node: their words could not both be read. */
const CLOSE_MINUTES = 40

/**
 * What a node's words need across before they are cut: a short name over its time ("Call 1",
 * "09:00"), beside its mark.
 */
const LABEL_PX = 88
/** What Join needs beside them. */
const JOIN_PX = 72
/** How wide an hour under the line is ("16"), and the time of now there with its margins ("16:14"). */
const HOUR_PX = 15
const NOW_PX = 44
/** How wide the line is taken to be before it is measured. */
const USUAL_PX = 1100

/**
 * The day's timeline: 08 to 20 by default, reaching out to the hour of anything earlier or later;
 * now, the stretch free until the next timed thing, and the things themselves, those too close to
 * read apart drawn as one node.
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

  // Close is as close as the line's width makes it: a narrow line (the inspector open beside Today)
  // puts things an hour apart into one node rather than cutting their words.
  const close = widthPx ? Math.max(CLOSE_MINUTES, (span * LABEL_PX) / widthPx) : CLOSE_MINUTES
  const groups: TimedItem[][] = []
  for (const item of sorted) {
    const last = groups.at(-1)
    if (last && item.start - last.at(-1)!.start < close) last.push(item)
    else groups.push([item])
  }
  const nodes = groups.map((group, i): TimelineNode => {
    const first = group[0]!
    const end = Math.max(...group.map((g) => g.end ?? g.start))
    const following = groups[i + 1]?.[0]
    return {
      key: group.map((g) => g.key).join('+'),
      items: group,
      at: share(first.start),
      until: share(end),
      room: following ? share(following.start) : 1,
      before: null,
    }
  })
  nodes.forEach((node, i) => {
    const px = LABEL_PX + (node.items.some((it) => it.joinUrl) ? JOIN_PX : 0)
    const words = px / line
    if (node.until + words <= 1) return
    const previous = nodes[i - 1]
    // After the one before it, unless that one runs on under it.
    const clear = previous && previous.until < node.at ? previous.until : 0
    node.before = Math.max(clear, node.at - words)
    if (previous) previous.room = node.before
  })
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
