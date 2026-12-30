import { describe, expect, it } from 'vitest'
import { instantOf, localOf } from '../../platform/zone'
import {
  endedBefore,
  ruleProblem,
  occurrencesIn,
  seriesBounds,
  type Exception,
  type Series,
} from './occurrences'

/**
 * Recurrences expanded in the meeting's own zone. Toronto and London change for DST on different
 * dates, so "the server's offset" is wrong for at least one of them for weeks a year.
 *
 * No database: this is arithmetic, and arithmetic that needs a container is arithmetic nobody
 * runs often enough.
 */

const weekly = (overrides: Partial<Series> = {}): Series => ({
  startsLocal: '2026-10-20T09:00',
  timeZone: 'America/Toronto',
  durationMinutes: 60,
  rrule: 'FREQ=WEEKLY;BYDAY=TU',
  ...overrides,
})

/** A Tuesday, which the weekly rules below fall on. */
const START = '2026-10-20T09:00'

const window = (from: string, to: string) => ({ from: new Date(from), to: new Date(to) })
const none: Exception[] = []

describe('one-off meetings', () => {
  it('is in the window when it overlaps it, not only when it is inside it', () => {
    // A meeting that started before the window and runs into it is happening during it.
    const series = weekly({ rrule: null, startsLocal: '2026-10-20T09:00', durationMinutes: 120 })
    const during = occurrencesIn(series, none, window('2026-10-20T14:00Z', '2026-10-20T15:00Z'))
    expect(during).toHaveLength(1)
    // 09:00 Toronto in October is 13:00Z; it ends at 15:00Z, so a window starting then misses it.
    expect(occurrencesIn(series, none, window('2026-10-20T15:00Z', '2026-10-20T16:00Z'))).toEqual(
      [],
    )
  })

  it('turns its wall clock into the instant that zone means', () => {
    const [one] = occurrencesIn(
      weekly({ rrule: null }),
      none,
      window('2026-10-01T00:00Z', '2026-11-01T00:00Z'),
    )
    // 2026-10-20 is EDT (UTC-4), so 09:00 local is 13:00Z.
    expect(one!.startsAt.toISOString()).toBe('2026-10-20T13:00:00.000Z')
    expect(one!.endsAt.toISOString()).toBe('2026-10-20T14:00:00.000Z')
  })
})

describe('a weekly meeting across a DST change', () => {
  it('stays at 09:00 in TORONTO, and the instant moves', () => {
    // Toronto leaves EDT on 2026-11-01. A series stored as an instant and
    // advanced by seven days would hold 13:00Z and move the meeting to 08:00 for the people in
    // the room.
    const got = occurrencesIn(weekly(), none, window('2026-10-20T00:00Z', '2026-11-18T00:00Z'))
    expect(got.map((o) => o.startsLocal)).toEqual([
      '2026-10-20T09:00',
      '2026-10-27T09:00',
      '2026-11-03T09:00',
      '2026-11-10T09:00',
      '2026-11-17T09:00',
    ])
    expect(got.map((o) => o.startsAt.toISOString())).toEqual([
      '2026-10-20T13:00:00.000Z',
      '2026-10-27T13:00:00.000Z',
      // EST from here: the same 09:00, an hour later in UTC.
      '2026-11-03T14:00:00.000Z',
      '2026-11-10T14:00:00.000Z',
      '2026-11-17T14:00:00.000Z',
    ])
  })

  it('stays at 09:00 in LONDON, which changes on a different day', () => {
    // Britain leaves BST on 2026-10-25, a week before Toronto leaves EDT. One server offset
    // cannot be right for both, which is why the zone is the event's and not the account's.
    const got = occurrencesIn(
      weekly({ timeZone: 'Europe/London' }),
      none,
      window('2026-10-20T00:00Z', '2026-11-04T00:00Z'),
    )
    expect(got.map((o) => o.startsAt.toISOString())).toEqual([
      '2026-10-20T08:00:00.000Z',
      // GMT from here.
      '2026-10-27T09:00:00.000Z',
      '2026-11-03T09:00:00.000Z',
    ])
    expect(new Set(got.map((o) => o.startsLocal.slice(11)))).toEqual(new Set(['09:00']))
  })

  it('keeps the two zones apart in the same window', () => {
    const toronto = occurrencesIn(weekly(), none, window('2026-10-27T00:00Z', '2026-10-28T00:00Z'))
    const london = occurrencesIn(
      weekly({ timeZone: 'Europe/London' }),
      none,
      window('2026-10-27T00:00Z', '2026-10-28T00:00Z'),
    )
    // Same wall clock, same day, one hour apart in reality -- the week between the two changes.
    expect(toronto[0]!.startsAt.toISOString()).toBe('2026-10-27T13:00:00.000Z')
    expect(london[0]!.startsAt.toISOString()).toBe('2026-10-27T09:00:00.000Z')
  })
})

describe('exceptions', () => {
  it('drops a cancelled occurrence and keeps the rest', () => {
    const got = occurrencesIn(
      weekly(),
      [
        {
          recurrenceId: '2026-10-27T09:00',
          cancelled: true,
          startsLocal: null,
          durationMinutes: null,
        },
      ],
      window('2026-10-20T00:00Z', '2026-11-04T00:00Z'),
    )
    expect(got.map((o) => o.recurrenceId)).toEqual(['2026-10-20T09:00', '2026-11-03T09:00'])
  })

  it('moves one occurrence without moving the series', () => {
    const got = occurrencesIn(
      weekly(),
      [
        {
          recurrenceId: '2026-10-27T09:00',
          cancelled: false,
          startsLocal: '2026-10-27T14:00',
          durationMinutes: 30,
        },
      ],
      window('2026-10-20T00:00Z', '2026-11-04T00:00Z'),
    )
    const moved = got.find((o) => o.recurrenceId === '2026-10-27T09:00')!
    expect(moved.startsLocal).toBe('2026-10-27T14:00')
    expect(moved.durationMinutes).toBe(30)
    // The ones around it are untouched.
    expect(got.filter((o) => o.startsLocal.endsWith('T09:00'))).toHaveLength(2)
  })

  it('finds an occurrence that was MOVED INTO the window from well outside it', () => {
    // This week's meeting moved to next Monday. The rule produces nothing near this window, so
    // walking the rule alone, even with the slack the zone conversion needs, would miss it.
    const got = occurrencesIn(
      weekly(),
      [
        {
          recurrenceId: '2026-10-27T09:00',
          cancelled: false,
          startsLocal: '2026-11-02T09:00',
          durationMinutes: 60,
        },
      ],
      window('2026-11-02T00:00Z', '2026-11-03T00:00Z'),
    )
    expect(got.map((o) => o.startsLocal)).toEqual(['2026-11-02T09:00'])
  })

  it('does not report a moved occurrence twice', () => {
    // It is reachable both by walking the rule and by the sweep that catches moves from outside;
    // a window holding both the old time and the new one must still show one meeting.
    const got = occurrencesIn(
      weekly(),
      [
        {
          recurrenceId: '2026-10-27T09:00',
          cancelled: false,
          startsLocal: '2026-10-28T09:00',
          durationMinutes: 60,
        },
      ],
      window('2026-10-26T00:00Z', '2026-10-30T00:00Z'),
    )
    expect(got.map((o) => o.startsLocal)).toEqual(['2026-10-28T09:00'])
  })

  it('keeps the occurrences in time order after a move', () => {
    const got = occurrencesIn(
      weekly(),
      [
        {
          recurrenceId: '2026-10-20T09:00',
          cancelled: false,
          startsLocal: '2026-10-29T09:00',
          durationMinutes: 60,
        },
      ],
      window('2026-10-19T00:00Z', '2026-11-04T00:00Z'),
    )
    const times = got.map((o) => o.startsAt.getTime())
    expect([...times].sort((a, b) => a - b)).toEqual(times)
  })
})

describe('rules', () => {
  it('takes the repeats the editor makes, ended or not', () => {
    for (const [rule, startsLocal] of [
      ['FREQ=DAILY', START],
      ['FREQ=WEEKLY;BYDAY=TU', START],
      ['FREQ=WEEKLY;INTERVAL=2;BYDAY=TU', START],
      ['FREQ=WEEKLY;BYDAY=MO,WE,FR', '2026-10-30T09:00'],
      ['FREQ=MONTHLY;BYMONTHDAY=8', '2026-10-08T09:00'],
      ['FREQ=WEEKLY;BYDAY=TU;UNTIL=20261103T085900Z', START],
    ] as const) {
      expect(ruleProblem(rule, startsLocal), rule).toBeNull()
    }
  })

  it('refuses every other repeat without walking it', () => {
    const began = Date.now()
    for (const rule of [
      // February 30th never comes, and finding that out walks every day to the year 9999.
      'FREQ=DAILY;BYMONTH=2;BYMONTHDAY=30',
      'FREQ=YEARLY;BYMONTH=2;BYMONTHDAY=30',
      'FREQ=MONTHLY;BYDAY=-1FR',
      'FREQ=MONTHLY;INTERVAL=12;BYMONTHDAY=31',
      'FREQ=MONTHLY;BYMONTHDAY=8,9',
      'FREQ=WEEKLY;BYDAY=TU;COUNT=10',
      'FREQ=DAILY;BYHOUR=9',
      'FREQ=HOURLY',
    ]) {
      expect(ruleProblem(rule, START), rule).toBe(
        'a meeting repeats daily, weekly on given days, or monthly on a date',
      )
    }
    expect(Date.now() - began).toBeLessThan(200)
  })

  it('refuses a start the rule does not fall on, and says where it first does', () => {
    // RFC 5545 makes the start the first occurrence and calls a set whose rule misses it
    // undefined -- and `rrule`, which expands it here, simply leaves the start out.
    expect(ruleProblem('FREQ=WEEKLY;BYDAY=MO', '2026-10-13T18:00')).toContain('2026-10-19T18:00')
    expect(ruleProblem('FREQ=MONTHLY;BYMONTHDAY=13', '2026-10-19T18:00')).toContain(
      '2026-11-13T18:00',
    )
    // A rule that ended before the meeting starts does not happen at all.
    expect(ruleProblem('FREQ=WEEKLY;UNTIL=20260601T235959Z', START)).toBe(
      'that repeat rule never happens',
    )
  })

  it('refuses a rule that parses but schedules nothing, and one that does not parse', () => {
    expect(ruleProblem('FREQ=WEEKLY;COUNT=0', START)).not.toBeNull()
    expect(ruleProblem('every other tuesday', START)).not.toBeNull()
    expect(ruleProblem('', START)).not.toBeNull()
  })

  it('refuses an interval nobody means', () => {
    expect(ruleProblem('FREQ=DAILY;INTERVAL=999999', START)).toBe('that interval is not a schedule')
  })

  it('refuses the spellings a regex and a parser disagree about', () => {
    // `rrule` is lenient about case and about an RRULE: prefix inside the body. The check reads
    // the parsed rule, so it sees whatever the expansion would.
    expect(ruleProblem('freq=secondly', START)).toBe(
      'a meeting repeats daily, weekly on given days, or monthly on a date',
    )
    expect(ruleProblem('RRULE:FREQ=HOURLY', START)).toBe(
      'a meeting repeats daily, weekly on given days, or monthly on a date',
    )
  })

  it('refuses a rule carrying a second line, whatever that line says', () => {
    // An RRULE body is one content line. A newline lets the stored string smuggle another
    // property into the text the parser is handed -- another RRULE, an RDATE, a DTSTART of its
    // own -- so what the parser sees stops being what the check read.
    // Built with an explicit newline rather than an escape: a source file is exactly the wrong
    // place to be casual about the character under test.
    const NEWLINE = String.fromCharCode(10)
    const smuggled = [
      `FREQ=DAILY${NEWLINE}RRULE:FREQ=SECONDLY`,
      `FREQ=DAILY${NEWLINE}DTSTART:00010101T000000Z`,
    ]
    for (const rule of smuggled) {
      expect(ruleProblem(rule, START), JSON.stringify(rule)).not.toBeNull()
      // And the expansion refuses it too, for a row written before the check existed.
      expect(
        occurrencesIn(
          weekly({ rrule: rule }),
          none,
          window('2026-10-20T00:00Z', '2026-11-01T00:00Z'),
        ).length,
      ).toBe(1)
    }
  })

  it('does not expand a stored rule it would have refused', () => {
    // A row written before a limit existed must not be expanded on every read for the life of
    // the workspace. It is reported as the one meeting its start describes.
    const got = occurrencesIn(
      weekly({ rrule: 'FREQ=DAILY;COUNT=5000000' }),
      none,
      window('2026-10-20T00:00Z', '2026-11-01T00:00Z'),
    )
    expect(got.map((o) => o.startsLocal)).toEqual(['2026-10-20T09:00'])
  })

  it('counts every other week as every other week', () => {
    const got = occurrencesIn(
      weekly({ rrule: 'FREQ=WEEKLY;INTERVAL=2;BYDAY=TU' }),
      none,
      window('2026-10-20T00:00Z', '2026-11-18T00:00Z'),
    )
    expect(got.map((o) => o.startsLocal.slice(0, 10))).toEqual([
      '2026-10-20',
      '2026-11-03',
      '2026-11-17',
    ])
  })

  it('stops where COUNT says, even in an open window', () => {
    const got = occurrencesIn(
      weekly({ rrule: 'FREQ=WEEKLY;BYDAY=TU;COUNT=2' }),
      none,
      window('2026-10-01T00:00Z', '2027-10-01T00:00Z'),
    )
    expect(got).toHaveLength(2)
  })

  it('reports the one meeting rather than nothing when a stored rule is unreadable', () => {
    // A calendar that renders nothing because one row is corrupt is worse than one that shows the
    // meeting it can still describe.
    const got = occurrencesIn(
      weekly({ rrule: 'FREQ=NONSENSE;;;' }),
      none,
      window('2026-10-01T00:00Z', '2026-11-01T00:00Z'),
    )
    expect(got.map((o) => o.startsLocal)).toEqual(['2026-10-20T09:00'])
  })
})

describe('seriesBounds', () => {
  const at = (iso: string) => new Date(iso)

  it('spans a one-off meeting from its start to its end', () => {
    expect(seriesBounds(weekly({ rrule: null }), none)).toEqual({
      firstStartsAt: at('2026-10-20T13:00:00Z'),
      lastEndsAt: at('2026-10-20T14:00:00Z'),
    })
  })

  it('has no end for a rule that never stops', () => {
    expect(seriesBounds(weekly(), none).lastEndsAt).toBeNull()
  })

  it('ends a rule with an end date no later than a meeting starting on it would end', () => {
    // UNTIL is the wall clock in the series' zone: 2026-11-10 23:59 in Toronto (EST, -05:00).
    const ended = weekly({ rrule: 'FREQ=WEEKLY;BYDAY=TU;UNTIL=20261110T235959Z' })
    expect(seriesBounds(ended, none).lastEndsAt).toEqual(at('2026-11-11T05:59:00Z'))
    // Every occurrence lies inside it.
    const all = occurrencesIn(ended, none, window('2026-10-01T00:00:00Z', '2027-01-01T00:00:00Z'))
    expect(all.map((o) => o.recurrenceId).at(-1)).toBe('2026-11-10T09:00')
  })

  it('ends a counted rule with its last occurrence', () => {
    const counted = weekly({ rrule: 'FREQ=WEEKLY;BYDAY=TU;COUNT=3' })
    expect(seriesBounds(counted, none).lastEndsAt).toEqual(at('2026-11-03T15:00:00Z'))
  })

  it('reaches an occurrence an override moved before the start or past the end', () => {
    const ended = weekly({ rrule: 'FREQ=WEEKLY;BYDAY=TU;UNTIL=20261027T235959Z' })
    const moved: Exception[] = [
      {
        recurrenceId: START,
        cancelled: false,
        startsLocal: '2026-10-19T08:00',
        durationMinutes: null,
      },
      {
        recurrenceId: '2026-10-27T09:00',
        cancelled: false,
        startsLocal: '2026-11-05T09:00',
        durationMinutes: 90,
      },
    ]
    expect(seriesBounds(ended, moved)).toEqual({
      firstStartsAt: at('2026-10-19T12:00:00Z'),
      lastEndsAt: at('2026-11-05T15:30:00Z'),
    })
  })

  it('leaves a cancelled occurrence out', () => {
    const once = weekly({ rrule: null })
    const cancelled: Exception[] = [
      { recurrenceId: START, cancelled: true, startsLocal: null, durationMinutes: null },
    ]
    expect(seriesBounds(once, cancelled)).toEqual(seriesBounds(once, none))
  })
})

describe('endedBefore', () => {
  it('stops the old series at its last date before the split', () => {
    const rule = endedBefore(weekly({ rrule: 'FREQ=WEEKLY;BYDAY=TU' }), '2026-11-03T09:00')
    expect(rule).toBe('FREQ=WEEKLY;BYDAY=TU;UNTIL=20261027T090000Z')
    const got = occurrencesIn(
      weekly({ rrule: rule }),
      none,
      window('2026-10-01T00:00Z', '2026-12-01T00:00Z'),
    )
    expect(got.map((o) => o.startsLocal.slice(0, 10))).toEqual(['2026-10-20', '2026-10-27'])
  })

  it('replaces an existing UNTIL or COUNT rather than adding a second one', () => {
    for (const rrule of [
      'FREQ=WEEKLY;COUNT=10;BYDAY=TU',
      'FREQ=WEEKLY;BYDAY=TU;UNTIL=20270101T000000Z',
    ]) {
      expect(endedBefore(weekly({ rrule }), '2026-11-03T09:00')).toBe(
        'FREQ=WEEKLY;BYDAY=TU;UNTIL=20261027T090000Z',
      )
    }
  })
})

describe('wall clocks and instants', () => {
  it('round-trips through a zone', () => {
    expect(localOf(instantOf('2026-10-20T09:00', 'America/Toronto'), 'America/Toronto')).toBe(
      '2026-10-20T09:00',
    )
    expect(localOf(instantOf('2026-07-01T23:30', 'Europe/London'), 'Europe/London')).toBe(
      '2026-07-01T23:30',
    )
  })

  it.each([
    ['2027-10-31T01:30', 'Europe/London', '2027-10-31T00:30:00.000Z'],
    ['2026-11-01T01:30', 'America/Toronto', '2026-11-01T05:30:00.000Z'],
    // Half an hour back, and the hours either side of it.
    ['2027-04-04T01:45', 'Australia/Lord_Howe', '2027-04-03T14:45:00.000Z'],
    ['2027-10-31T00:30', 'Europe/London', '2027-10-30T23:30:00.000Z'],
    ['2027-10-31T02:30', 'Europe/London', '2027-10-31T02:30:00.000Z'],
  ])('takes the first of the two %s in %s', (local, zone, instant) => {
    expect(instantOf(local, zone).toISOString()).toBe(instant)
  })

  // Nuuk changes late in the evening, a day after the one its own offset rules name.
  it.each([
    ['2011-03-26T23:00', '2011-03-27T01:00:00.000Z'],
    ['2011-10-29T23:00', '2011-10-30T02:00:00.000Z'],
  ])('gives %s in America/Godthab the instant that reads so', (local, instant) => {
    expect(instantOf(local, 'America/Godthab').toISOString()).toBe(instant)
    expect(localOf(new Date(instant), 'America/Godthab')).toBe(local)
  })

  it('resolves a clock the spring-forward skips rather than failing', () => {
    // 2026-03-08 02:30 does not exist in Toronto. A meeting booked into the gap lands after the
    // jump, which is what every calendar does with one.
    const at = instantOf('2026-03-08T02:30', 'America/Toronto')
    expect(Number.isNaN(at.getTime())).toBe(false)
    expect(at.toISOString()).toBe('2026-03-08T07:30:00.000Z')
  })
})

describe('what one request may cost', () => {
  it('bounds the walk itself, not its result', () => {
    // `FREQ=SECONDLY` over a month is 2,646,001 occurrences and 5.5s of one core. A limit applied
    // after `between()` returns bounds nothing: the array is already built.
    const started = Date.now()
    const got = occurrencesIn(
      weekly({ rrule: 'FREQ=SECONDLY', startsLocal: '2026-01-01T00:00', durationMinutes: 1 }),
      none,
      window('2026-01-01T00:00Z', '2026-02-01T00:00Z'),
    )
    expect(got.length).toBeLessThanOrEqual(2000)
    // Two seconds is ten times what the bounded walk costs and less than half the unbounded one;
    // the point is the ceiling, not the exact number.
    expect(Date.now() - started).toBeLessThan(2000)
  })

  it('still answers a normal question in full', () => {
    // The bound must never cut a real schedule short. The window runs from 2026-10-20 to
    // 2027-10-19 00:00Z, and the last 09:00 Toronto before it closes is 2027-10-18 -- 364 days of
    // meetings, well under the ceiling and every one of them reported.
    const got = occurrencesIn(
      weekly({ rrule: 'FREQ=DAILY' }),
      none,
      window('2026-10-20T00:00Z', '2027-10-19T00:00Z'),
    )
    expect(got).toHaveLength(364)
    expect(got[0]!.startsLocal).toBe('2026-10-20T09:00')
    expect(got[363]!.startsLocal).toBe('2027-10-18T09:00')
  })
})

describe('a window years after the start', () => {
  const START = '2020-01-31T09:00'
  it.each([
    'FREQ=DAILY',
    'FREQ=DAILY;INTERVAL=5',
    'FREQ=WEEKLY',
    'FREQ=WEEKLY;INTERVAL=2;BYDAY=FR,SU',
    'FREQ=WEEKLY;INTERVAL=3;WKST=SU;BYDAY=FR,SU',
    'FREQ=MONTHLY;BYMONTHDAY=31',
    'FREQ=MONTHLY',
    'FREQ=WEEKLY;BYDAY=FR;UNTIL=20240315T090000',
    'FREQ=DAILY;COUNT=900',
  ])('has the dates a walk from the start gives: %s', (rrule) => {
    const series = {
      startsLocal: START,
      timeZone: 'America/Toronto',
      durationMinutes: 30,
      rrule,
    }
    const all = occurrencesIn(series, [], {
      from: new Date('2020-01-01T00:00:00Z'),
      to: new Date('2024-07-01T00:00:00Z'),
    })
    for (const day of ['2020-02-01', '2022-05-30', '2024-02-29', '2024-03-10', '2024-03-15']) {
      const from = new Date(`${day}T14:00:00Z`)
      const to = new Date(from.getTime() + 80 * 86_400_000)
      const within = all.filter((o) => o.endsAt > from && o.startsAt < to)
      expect(occurrencesIn(series, [], { from, to })).toEqual(within)
    }
  })
})
