import { describe, expect, it } from 'vitest'
import { afterDoneFrom, repeatBase, repeatName, ruleChoices, ruleUntil, splitUntil } from './repeat'

const TODAY = '2026-11-04'

describe('ruleChoices', () => {
  it('names each rule after the day, Sunday Nov 1 here', () => {
    expect(ruleChoices('2026-11-01').map((c) => c.label)).toEqual([
      'Daily',
      'Weekly on Sunday',
      'Every other Sunday',
      'Monthly on the 1st',
      'Yearly on November 1',
    ])
  })

  it('says the 2nd, 3rd, 11th and 23rd as they are said', () => {
    const monthly = (day: string) => ruleChoices(day)[3]!.label
    expect(monthly('2026-11-02')).toBe('Monthly on the 2nd')
    expect(monthly('2026-11-03')).toBe('Monthly on the 3rd')
    expect(monthly('2026-11-11')).toBe('Monthly on the 11th')
    expect(monthly('2026-11-23')).toBe('Monthly on the 23rd')
  })
})

describe('repeatName', () => {
  it('names every rule the editor offers as the editor does', () => {
    for (const choice of ruleChoices('2026-10-31'))
      expect(repeatName({ kind: 'rule', rule: choice.rule }, TODAY)).toBe(choice.label)
  })

  it('says an after-done repeat with its unit, one or many', () => {
    expect(repeatName({ kind: 'after', every: 3, unit: 'day' }, TODAY)).toBe('3 days after done')
    expect(repeatName({ kind: 'after', every: 1, unit: 'month' }, TODAY)).toBe('1 month after done')
  })

  it('says when a rule ends', () => {
    expect(repeatName({ kind: 'rule', rule: 'FREQ=DAILY;UNTIL=20261201' }, TODAY)).toBe(
      'Daily, until Dec 1',
    )
  })

  it('still says a rule it does not offer in words', () => {
    expect(repeatName({ kind: 'rule', rule: 'FREQ=WEEKLY;INTERVAL=3' }, TODAY)).toBe(
      'Every 3 weeks',
    )
    expect(repeatName({ kind: 'rule', rule: 'FREQ=WEEKLY;BYDAY=MO,WE' }, TODAY)).toBe(
      'Weekly on Mon, Wed',
    )
  })
})

describe('until', () => {
  it('comes off a rule and goes back on', () => {
    expect(splitUntil('FREQ=DAILY;UNTIL=20261201')).toEqual({
      rule: 'FREQ=DAILY',
      until: '2026-12-01',
    })
    expect(splitUntil('FREQ=DAILY')).toEqual({ rule: 'FREQ=DAILY', until: null })
    expect(ruleUntil('FREQ=DAILY', '2026-12-01')).toBe('FREQ=DAILY;UNTIL=20261201')
    expect(ruleUntil('FREQ=DAILY', null)).toBe('FREQ=DAILY')
  })
})

describe('afterDoneFrom', () => {
  it('counts from the day it is finished', () => {
    expect(afterDoneFrom(TODAY, 3, 'day')).toBe('2026-11-07')
    expect(afterDoneFrom(TODAY, 2, 'week')).toBe('2026-11-18')
    expect(afterDoneFrom('2026-01-31', 1, 'month')).toBe('2026-02-28')
  })
})

describe('repeatBase', () => {
  it('counts from the plan, else from the day the deadline falls on where the person is', () => {
    expect(repeatBase({ scheduledOn: '2026-11-01', dueAt: null }, 'UTC')).toEqual({
      day: '2026-11-01',
      from: 'plan',
    })
    expect(
      repeatBase({ scheduledOn: null, dueAt: '2026-11-04T23:30:00Z' }, 'Asia/Shanghai'),
    ).toEqual({ day: '2026-11-05', from: 'due' })
    expect(repeatBase({ scheduledOn: null, dueAt: null }, 'UTC')).toBeNull()
  })
})
