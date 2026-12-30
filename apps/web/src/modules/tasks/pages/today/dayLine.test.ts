import { describe, expect, it } from 'vitest'
import {
  clockOf,
  dayTimeline,
  lengthOf,
  minutesInto,
  minutesOf,
  placeNames,
  type TimedItem,
} from './dayLine'

const meeting = (key: string, start: string, end: string): TimedItem => ({
  key,
  kind: 'meeting',
  title: key,
  start: minutesOf(start),
  end: minutesOf(end),
})
const due = (key: string, at: string): TimedItem => ({
  key,
  kind: 'due',
  title: key,
  start: minutesOf(at),
})

describe('the day timeline', () => {
  it('runs 08 to 20, with now, the free stretch and the things in their places', () => {
    // The acceptance: 09:10, a 14:00 meeting, an 18:00 deadline.
    const line = dayTimeline(
      [meeting('screen', '14:00', '15:00'), due('round', '18:00')],
      minutesOf('09:10'),
    )
    expect([line.fromHour, line.toHour]).toEqual([8, 20])
    expect(line.ticks.map((t) => t.hour)).toEqual([8, 10, 12, 14, 16, 18, 20])
    expect(line.now).toBeCloseTo(70 / 720)
    expect(line.free).toEqual({ at: 70 / 720, until: 360 / 720, minutes: 290 })
    expect(lengthOf(line.free!.minutes)).toBe('4h 50m')
    expect(line.nodes.map((n) => [n.key, n.at, n.until])).toEqual([
      ['screen', 0.5, 420 / 720],
      ['round', 600 / 720, 600 / 720],
    ])
  })

  it('reaches out to the hour of anything earlier or later', () => {
    const line = dayTimeline([meeting('early', '07:30', '08:00'), due('late', '21:15')], 600)
    expect([line.fromHour, line.toHour]).toEqual([7, 22])
    expect(line.ticks[0]).toEqual({ hour: 7, at: 0 })
  })

  it('leaves out an hour that the time of now touches', () => {
    const hours = (now: string, width?: number, items: TimedItem[] = []) =>
      dayTimeline(items, minutesOf(now), width).ticks.map((t) => t.hour)
    const all = [8, 10, 12, 14, 16, 18, 20]
    const but = (...gone: number[]) => all.filter((h) => !gone.includes(h))
    expect(hours('16:14', 1300)).toEqual(but(16))
    expect(hours('17:00', 1300)).toEqual(all)
    expect(hours('15:45', 1300)).toEqual(but(16))
    // At its two ends.
    expect(hours('08:05', 1300)).toEqual(but(8))
    expect(hours('19:55', 1300)).toEqual(but(20))
    // An hour stands nearer the time on a narrow line.
    expect(hours('16:40', 1300)).toEqual(all)
    expect(hours('16:40', 358)).toEqual(but(16))
    expect(hours('20:44', 358, [due('late', '23:00')])).toEqual([8, 10, 12, 14, 16, 18, 22])
    // Off the line, it touches none.
    expect(hours('21:00', 1300)).toEqual(all)
  })

  it('has nothing free while something is on, and no now outside the line', () => {
    expect(dayTimeline([meeting('m', '09:00', '10:00')], minutesOf('09:30')).free).toBeNull()
    const night = dayTimeline([due('d', '18:00')], minutesOf('23:00'))
    expect(night.now).toBeNull()
    expect(night.free).toBeNull()
  })

  it('says a length the short way', () => {
    expect(lengthOf(50)).toBe('50m')
    expect(lengthOf(120)).toBe('2h')
    expect(lengthOf(0)).toBe('0m')
  })
})

describe('the names under the line', () => {
  const names = (...at: number[]) => at.map((x, i) => ({ key: `n${i}`, at: x, width: 100 }))
  const lanes = (p: ReturnType<typeof placeNames>) =>
    [...p.placed].map(([key, v]) => [key, v.lane, v.left])

  it('stand on one line where they fit, from their marks on', () => {
    const p = placeNames(names(0, 200, 400), 1000, 70)
    expect(lanes(p)).toEqual([
      ['n0', 0, 0],
      ['n1', 0, 200],
      ['n2', 0, 400],
    ])
    expect([p.lanes, p.more]).toEqual([1, null])
  })

  it('go a line lower where the one before is in the way', () => {
    const p = placeNames(names(300, 350, 400, 520), 1000, 70)
    expect(lanes(p)).toEqual([
      ['n0', 0, 300],
      ['n1', 1, 350],
      ['n2', 2, 400],
      ['n3', 0, 520],
    ])
    expect(p.lanes).toBe(3)
  })

  it('end with the line when their mark is near its end', () => {
    expect(lanes(placeNames(names(980), 1000, 70))).toEqual([['n0', 0, 900]])
  })

  it('gather behind one "+N more" past three lines, which covers no name', () => {
    const p = placeNames(names(300, 310, 320, 330, 340), 1000, 70)
    expect(lanes(p)).toEqual([
      ['n0', 0, 300],
      ['n1', 1, 310],
    ])
    expect(p.more).toEqual({ left: 330, keys: ['n2', 'n3', 'n4'] })
  })
})

describe('a meeting that runs past midnight', () => {
  const at = (iso: string) => minutesInto('2026-10-22', new Date(iso), 'UTC')

  it('is placed from the midnight of the day shown', () => {
    expect(at('2026-10-21T23:30:00Z')).toBe(-30)
    expect(at('2026-10-22T01:30:00Z')).toBe(90)
    expect(at('2026-10-23T01:00:00Z')).toBe(1500)
    expect([-30, 90, 1500].map(clockOf)).toEqual(['23:30', '01:30', '01:00'])
  })

  it('reaches the end of the day', () => {
    const late: TimedItem = { ...due('late', '23:00'), kind: 'meeting', end: 1500 }
    const line = dayTimeline([meeting('call', '20:00', '21:00'), late], minutesOf('12:00'))
    expect([line.fromHour, line.toHour]).toEqual([8, 24])
    expect(line.nodes[1]!.until).toBe(1)
    // It is on until it ends: nothing is free then.
    expect(dayTimeline([late], minutesOf('23:30')).free).toBeNull()
  })

  it('begun the day before runs from the start of the line', () => {
    const item: TimedItem = { ...due('night', '00:00'), kind: 'meeting', start: -30, end: 90 }
    const line = dayTimeline([item], 30)
    expect(line.fromHour).toBe(0)
    expect(line.nodes[0]!.at).toBe(0)
    expect(line.free).toBeNull()
  })
})
