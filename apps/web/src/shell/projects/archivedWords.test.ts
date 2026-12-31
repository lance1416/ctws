import { describe, expect, it } from 'vitest'
import { endQuestion, stillRepeats, tasksOutOfSight } from './archivedWords'

const sync = {
  id: '1',
  title: 'Recipe app sync',
  every: 'every 2 weeks',
  next: '2026-11-16',
  earlier: 5,
}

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

describe('endQuestion', () => {
  it('says from which day they go and how many stay', () => {
    const on = '2026-11-10'
    expect(endQuestion([sync], on)).toBe(
      'End Recipe app sync? Mon, Nov 16 and all later ones go. The 5 earlier ones stay. You can get them back for 30 days.',
    )
    expect(endQuestion([{ ...sync, earlier: 1 }], on)).toMatch(
      /go\. The earlier one stays\. You can get them back for 30 days\.$/,
    )
    expect(endQuestion([{ ...sync, earlier: 0 }], on)).toMatch(
      /all later ones go\. You can get them back for 30 days\.$/,
    )
  })

  it('names several, the first two of four or more', () => {
    const on = '2026-11-10'
    const of = (title: string, earlier = 0) => ({ ...sync, title, earlier })
    expect(endQuestion([sync, of('Weekly review')], on)).toBe(
      'End 2 series? All later dates of Recipe app sync and Weekly review go. The earlier ones stay. You can get them back for 30 days.',
    )
    expect(endQuestion([of('A'), of('B'), of('C')], on)).toBe(
      'End 3 series? All later dates of A, B and C go. You can get them back for 30 days.',
    )
    expect(endQuestion([of('A'), of('B'), of('C'), of('D')], on)).toBe(
      'End 4 series? All later dates of A, B and 2 more go. You can get them back for 30 days.',
    )
  })
})

describe('tasksOutOfSight', () => {
  it('counts the open tasks, and says nothing of none', () => {
    expect(tasksOutOfSight(7)).toBe('Its 7 open tasks do not show in Today or on the Workbench.')
    expect(tasksOutOfSight(1)).toBe('Its 1 open task does not show in Today or on the Workbench.')
    expect(tasksOutOfSight(0)).toBeNull()
  })
})
