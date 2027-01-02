import { TASK_EVENT_TYPES } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { wordsOf } from '../../../platform/ui/wordsOf'
import { describeTaskChange } from './describeChange'

const TZ = 'Europe/London'
const TODAY = '2026-10-22'
const text = (type: string, payload: unknown) => {
  const line = describeTaskChange({ type, payload }, TZ, TODAY)
  return line ? wordsOf(line.text) : undefined
}
/** With the spaces that do not break as plain ones. */
const say = (type: string, payload: unknown) => text(type, payload)?.replaceAll('\u00a0', ' ')

describe('describeTaskChange', () => {
  it('says what a status became, and nothing for a parent’s, which follows its children', () => {
    expect(say('status_changed', { from: 'todo', to: 'in_progress' })).toBe('Started')
    expect(say('status_changed', { from: 'in_progress', to: 'done' })).toBe('Done')
    expect(
      say('status_changed', { from: 'todo', to: 'in_progress', derived: true }),
    ).toBeUndefined()
  })

  it('says a deadline by its day on the account’s clock, and a plan by its day', () => {
    // 23:30 UTC on the 22nd is the 23rd in London.
    expect(say('due_changed', { from: null, to: '2026-10-22T23:30:00.000Z' })).toBe('Due Oct 23')
    expect(
      say('due_changed', { from: '2026-10-22T11:00:00.000Z', to: '2026-10-24T11:00:00.000Z' }),
    ).toBe('Due Oct 22 → Oct 24')
    // The time alone moved: London is an hour ahead of UTC until October 25.
    expect(
      say('due_changed', { from: '2026-10-22T11:00:00.000Z', to: '2026-10-22T17:30:00.000Z' }),
    ).toBe('Due Oct 22, 12:00 → 18:30')
    expect(say('due_changed', { from: '2026-10-22T11:00:00.000Z', to: null })).toBe(
      'Due day cleared',
    )
    // Into another year, the years are said: the day alone could read as unchanged.
    expect(say('scheduled_changed', { from: '2026-12-15', to: '2027-12-15' })).toBe(
      'Planned Dec 15, 2026 → Dec 15, 2027',
    )
    // In one other year, it is said once, at the end.
    expect(
      say('due_changed', { from: '2028-12-20T11:00:00.000Z', to: '2028-12-27T11:00:00.000Z' }),
    ).toBe('Due Dec 20 → Dec 27, 2028')
    expect(say('due_changed', { from: null, to: '2028-12-27T11:00:00.000Z' })).toBe(
      'Due Dec 27, 2028',
    )
    expect(say('scheduled_changed', { from: null, to: '2026-10-22' })).toBe('Planned Oct 22')
    expect(say('scheduled_changed', { from: '2026-10-22', to: null })).toBe('Plan cleared')
  })

  it('says from whom to whom a task went, and nobody as no person', () => {
    const [maya, owen] = [
      { id: 'm', name: 'Maya Lindqvist' },
      { id: 'o', name: 'Owen Park' },
    ]
    expect(say('assignee_changed', { from: null, to: maya })).toBe(
      'Person changed from no person to Maya Lindqvist',
    )
    expect(say('assignee_changed', { from: maya, to: owen })).toBe(
      'Person changed from Maya Lindqvist to Owen Park',
    )
    // Who left the team had it until then.
    expect(say('assignee_changed', { from: owen, to: null, left: true })).toBe(
      'Person changed from Owen Park to no person',
    )
  })

  it('breaks a line between its days, and never inside one', () => {
    expect(text('scheduled_changed', { from: '2026-12-20', to: '2027-01-15' })).toBe(
      'Planned Dec\u00a020,\u00a02026 → Jan\u00a015,\u00a02027',
    )
    expect(text('scheduled_changed', { from: null, to: '2028-12-27' })).toBe(
      'Planned Dec\u00a027,\u00a02028',
    )
  })

  it('says a rename by what it was, a stage by its name, and skips what it does not know', () => {
    expect(say('created', { from: null, to: { title: 'x' } })).toBe('Created')
    expect(say('title_changed', { from: 'Old', to: 'New' })).toBe('Renamed from “Old”')
    expect(say('stage_changed', { from: null, to: 'Onsite' })).toBe('Stage set to Onsite')
    // From what, when it had one.
    expect(say('stage_changed', { from: 'Phone screen', to: 'Onsite' })).toBe(
      'Stage Phone screen → Onsite',
    )
    expect(say('stage_changed', { from: 'Onsite', to: null })).toBe('Stage cleared')
    expect(say('stage_renamed', { from: 'Phone Screen', to: 'Phone screen' })).toBe(
      'Stage renamed Phone Screen → Phone screen',
    )
    // What it waits on, by the title kept with the change; an older change says less.
    expect(say('dependency_added', { blockerId: 'x', title: 'Update the CV' })).toBe(
      'Waiting on Update the CV',
    )
    expect(say('dependency_added', { blockerId: 'x' })).toBe('Waiting on another task')
    expect(say('dependency_removed', { blockerId: 'x', title: 'Update the CV' })).toBe(
      'No longer waiting on Update the CV',
    )
    expect(say('something_new', {})).toBeUndefined()
  })

  it('has a mark on every line', () => {
    const lines = TASK_EVENT_TYPES.map((type) => {
      const to = type === 'status_changed' ? 'done' : '2026-10-22'
      return {
        type,
        line: describeTaskChange({ type, payload: { from: '2026-10-21', to } }, TZ, TODAY),
      }
    })
    expect(lines.filter((l) => l.line && !l.line.mark).map((l) => l.type)).toEqual([])
  })
})
