import { describe, expect, it } from 'vitest'
import { stillRepeats, tasksOutOfSight } from './archivedWords'

const sync = { id: '1', title: 'Recipe app sync', every: 'every 2 weeks' }

describe('stillRepeats', () => {
  it('names the one there is, and how often where that is asked', () => {
    expect(stillRepeats([sync])).toBe('“Recipe app sync” still repeats.')
    expect(stillRepeats([sync], { often: true })).toBe(
      '“Recipe app sync” still repeats, every 2 weeks.',
    )
    expect(stillRepeats([{ ...sync, every: null }], { often: true })).toBe(
      '“Recipe app sync” still repeats.',
    )
  })

  it('counts several, and says nothing of none', () => {
    expect(stillRepeats([sync, sync, sync], { often: true })).toBe('3 meetings still repeat.')
    expect(stillRepeats([])).toBeNull()
  })
})

describe('tasksOutOfSight', () => {
  it('counts the open tasks, and says nothing of none', () => {
    expect(tasksOutOfSight(7)).toBe('Its 7 open tasks do not show in Today or on the Workbench.')
    expect(tasksOutOfSight(1)).toBe('Its 1 open task does not show in Today or on the Workbench.')
    expect(tasksOutOfSight(0)).toBeNull()
  })
})
