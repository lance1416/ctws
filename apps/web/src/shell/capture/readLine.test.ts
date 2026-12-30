import type { ProjectId } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { datesOf, readLine, titleOf, type Part } from './readLine'

// A Wednesday.
const WED = '2026-11-04'
const atlas = { id: 'p-atlas' as ProjectId, name: 'Atlas' }
const attic = { id: 'p-attic' as ProjectId, name: 'Attic clear-out' }
const projects = [atlas, attic]

const read = (line: string, today = WED, more: { kept?: Set<string>; datesToo?: boolean } = {}) =>
  readLine(line, { today, projects, datesToo: more.datesToo ?? true, kept: more.kept ?? new Set() })
const said = (line: string, parts: Part[]) => parts.map((p) => line.slice(p.from, p.to))

describe('readLine', () => {
  it('reads a plan day and a project, and leaves the rest as the title', () => {
    const line = 'Call Anna tomorrow #Atlas'
    const parts = read(line)
    expect(said(line, parts)).toEqual(['tomorrow', '#Atlas'])
    expect(datesOf(parts, WED).plan).toBe('2026-11-05')
    expect(parts[1]).toMatchObject({ kind: 'project', projectId: atlas.id })
    expect(titleOf(line, parts)).toBe('Call Anna')
  })

  it('reads a deadline with its time, and no plan', () => {
    const line = 'Send invoice due Fri at 4pm'
    const parts = read(line)
    expect(said(line, parts)).toEqual(['due Fri at 4pm'])
    expect(datesOf(parts, WED)).toEqual({
      plan: null,
      due: { day: '2026-11-06', time: '16:00' },
      repeat: null,
    })
    expect(titleOf(line, parts)).toBe('Send invoice')
  })

  it.each([
    ['by Nov 12 at 16:00', { day: '2026-11-12', time: '16:00' }],
    ['due tomorrow at 9:30 am', { day: '2026-11-05', time: '09:30' }],
    ['due 12 Nov', { day: '2026-11-12', time: null }],
    ['due Fri at 12am', { day: '2026-11-06', time: '00:00' }],
  ])('reads "%s" as a deadline', (words, due) => {
    expect(datesOf(read(`Pay ${words}`), WED).due).toEqual(due)
  })

  it('gives a plan day no time: "at 4pm" after it stays words', () => {
    const line = 'Ring Lena tomorrow at 4pm'
    const parts = read(line)
    expect(said(line, parts)).toEqual(['tomorrow'])
    expect(titleOf(line, parts)).toBe('Ring Lena at 4pm')
  })

  it.each([
    ['today', WED],
    ['Tomorrow', '2026-11-05'],
    ['fri', '2026-11-06'],
    ['Friday', '2026-11-06'],
    // The first one after today: on a Wednesday, the next.
    ['wed', '2026-11-11'],
    ['next week', '2026-11-09'],
    ['Nov 12', '2026-11-12'],
    ['12 Nov', '2026-11-12'],
    ['November 12th', '2026-11-12'],
    ['2026-11-12', '2026-11-12'],
    // Gone this year, so next year's; a year written is kept.
    ['Mar 3', '2027-03-03'],
    ['Mar 3 2026', '2026-03-03'],
    // Today is not gone.
    ['Nov 4', WED],
  ])('reads "%s" as a plan day', (words, day) => {
    expect(datesOf(read(`Renew passport ${words}`), WED).plan).toBe(day)
  })

  it.each(['11/12', '12.11', 'Feb 30', 'month', 'Sunday2', 'tues'])(
    'does not read "%s"',
    (words) => {
      expect(read(`Plan ${words}`)).toEqual([])
    },
  )

  it('of two plan days takes the last; the first stays in the title', () => {
    const line = 'Move the call from Mon to Thu'
    const parts = read(line)
    expect(said(line, parts)).toEqual(['to Thu'])
    expect(titleOf(line, parts)).toBe('Move the call from Mon')
  })

  it('reads a weekday ending at a full stop, which can be kept as words', () => {
    const line = 'Read about Monday.com'
    const parts = read(line)
    expect(said(line, parts)).toEqual(['Monday'])
    const kept = new Set(parts.map((p) => p.key))
    expect(read(line, WED, { kept })).toEqual([])
  })

  it.each([
    ['Measure the windows on Saturday', 'Measure the windows', '2026-11-07'],
    ['Measure the windows On saturday #Atlas', 'Measure the windows', '2026-11-07'],
    ['Lunch on Monday with Ana', 'Lunch with Ana', '2026-11-09'],
    ['Away from Friday', 'Away', '2026-11-06'],
    ['Away until Nov 12', 'Away', '2026-11-12'],
    ['Slides for tomorrow', 'Slides', '2026-11-05'],
    ['Move the call to Thursday at 4pm', 'Move the call at 4pm', '2026-11-05'],
    ['Book a table on the 12 Nov', 'Book a table', '2026-11-12'],
    ['Call Tom next Tuesday', 'Call Tom', '2026-11-10'],
    ['Call Tom on next Friday', 'Call Tom', '2026-11-13'],
    ['Call Tom this Friday', 'Call Tom', '2026-11-06'],
    // The small word is another's: it stays.
    ['Report from Monday meeting', 'Report from meeting', '2026-11-09'],
    ['Carry on tomorrow', 'Carry on', '2026-11-05'],
    ['Move on from it Friday', 'Move on from it', '2026-11-06'],
  ])('takes the small word before a day out with it: %s', (line, title, day) => {
    const parts = read(line)
    expect(titleOf(line, parts)).toBe(title)
    expect(datesOf(parts, WED).plan).toBe(day)
  })

  it('takes it out before a deadline and a repeat too', () => {
    for (const [line, title] of [
      ['Send it due on Friday', 'Send it'],
      ['Send it by next Friday', 'Send it'],
      ['Water plants on every Monday', 'Water plants'],
    ] as const)
      expect(titleOf(line, read(line))).toBe(title)
    expect(datesOf(read('Send it by next Friday'), WED).due?.day).toBe('2026-11-13')
  })

  it.each([
    'Ask who sat next to Ana',
    'Sat down with Ana',
    'He sat',
    'Buy sun cream',
    'Sun cream for the trip',
    'Read in the sun',
    'They wed in May',
    'March 10 km for charity',
    'We may go, or march on',
    'Plan the wedding, Fridays off',
    'Watch the monkeys on a sunny day',
    'Write up last Friday',
    'Buy the Sunday paper',
    'Look at Black Friday prices',
    'Send the second monthly report on time',
  ])('leaves what only looks like a day: %s', (line) => {
    expect(read(line)).toEqual([])
    expect(titleOf(line, [])).toBe(line)
  })

  it.each([
    ['Dentist sat', '2026-11-07'],
    ['Dentist sun 10am', '2026-11-08'],
    ['Dentist on wed', '2026-11-11'],
    ['Dentist Sat with Tom', '2026-11-07'],
    ['Sun: dentist', '2026-11-08'],
  ])('still reads the short one that is a day: %s', (line, day) => {
    expect(datesOf(read(line), WED).plan).toBe(day)
  })

  it('keeps a part kept as words whole: the day inside a kept deadline is not read', () => {
    const line = 'Ship due Fri'
    const kept = new Set(read(line).map((p) => p.key))
    expect(read(line, WED, { kept })).toEqual([])
  })

  it.each([
    ['every month on the 1st', { kind: 'rule', rule: 'FREQ=MONTHLY;BYMONTHDAY=1' }, '2026-12-01'],
    ['every Monday', { kind: 'rule', rule: 'FREQ=WEEKLY;BYDAY=MO' }, '2026-11-09'],
    ['every Wednesday', { kind: 'rule', rule: 'FREQ=WEEKLY;BYDAY=WE' }, WED],
    ['every other Fri', { kind: 'rule', rule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR' }, '2026-11-06'],
    ['every day', { kind: 'rule', rule: 'FREQ=DAILY' }, WED],
    ['every 2 weeks', { kind: 'rule', rule: 'FREQ=WEEKLY;INTERVAL=2' }, WED],
    [
      'every month on the last day',
      { kind: 'rule', rule: 'FREQ=MONTHLY;BYMONTHDAY=-1' },
      '2026-11-30',
    ],
    ['every 3 days after done', { kind: 'after', every: 3, unit: 'day' }, WED],
    ['every month after done', { kind: 'after', every: 1, unit: 'month' }, WED],
  ])('reads "%s" as a repeat, planned for its first day', (words, repeat, plan) => {
    const line = `Pay rent ${words}`
    const parts = read(line)
    expect(said(line, parts)).toEqual([words])
    expect(datesOf(parts, WED)).toEqual({ plan, due: null, repeat })
    expect(titleOf(line, parts)).toBe('Pay rent')
  })

  it('plans a repeat on the day written, when one is', () => {
    const parts = read('Standup every Monday Nov 16')
    expect(datesOf(parts, WED).plan).toBe('2026-11-16')
  })

  it('on a Monday, plans "every Monday" for that day', () => {
    const MON = '2026-11-09'
    expect(datesOf(read('Standup notes every Monday', MON), MON).plan).toBe(MON)
  })

  it('reads the longest project name, spaces and all, and no name that is not one', () => {
    expect(read('Sort boxes #attic clear-out')).toMatchObject([{ projectId: attic.id }])
    expect(read('#Foo bar')).toEqual([])
    expect(titleOf('#Foo bar', [])).toBe('#Foo bar')
    expect(read('Tag #Atlases')).toEqual([])
  })

  it('reads only the project for a reading', () => {
    const line = 'https://example.com/tomorrow #Atlas tomorrow'
    expect(said(line, read(line, WED, { datesToo: false }))).toEqual(['#Atlas'])
  })

  it('does not read Chinese day words', () => {
    expect(read('明天 给 Anna 打电话')).toEqual([])
  })

  it('reads inside a word only from its start', () => {
    expect(read('Postmonday sync')).toEqual([])
    expect(read('task#Atlas')).toEqual([])
  })

  it.each([
    'Write today’s standup notes',
    "Send tomorrow's plan",
    'Buy Sun-Times',
    'Fix Mon-Fri schedule',
    'Read https://x.com/2026-12-30/post',
    'See https://x.com/#atlas',
    'See https://monday.com/today',
    'Compare x.com/2026-12-30 and www.today.com',
  ])('leaves words and addresses whole: %s', (line) => {
    expect(read(line)).toEqual([])
    expect(titleOf(line, [])).toBe(line)
  })

  it('reads a day beside marks that are not of a word', () => {
    for (const line of ['Call Anna (tomorrow)', 'Call Anna, tomorrow!', 'Call Anna - tomorrow'])
      expect(said(line, read(line)), line).toEqual(['tomorrow'])
  })

  it('makes one line of several', () => {
    expect(titleOf('one\n  two', [])).toBe('one two')
  })
})
