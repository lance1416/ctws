import { describe, expect, it } from 'vitest'
import { lastWords, rhythmChoices } from './rhythm'

const labels = (...args: Parameters<typeof rhythmChoices>) =>
  rhythmChoices(...args).choices.map((c) => c.label)

describe('how often to be in touch', () => {
  it('offers what the circles say first, and Off for them too', () => {
    expect(labels(null, '1w').slice(0, 3)).toEqual([
      'From circles: Every week',
      'Off, even for circles',
      'Every week',
    ])
    expect(rhythmChoices(null, '1w')).toMatchObject({ value: null, said: 'Every week' })
    expect(rhythmChoices('off', '1w')).toMatchObject({
      value: 'off',
      said: 'Off, even for circles',
    })
  })

  it('has only Off without such a circle, whichever way it is off', () => {
    expect(labels('1m', null).slice(0, 2)).toEqual(['Off', 'Every week'])
    expect(rhythmChoices('off', null)).toMatchObject({ value: null, said: 'Off' })
    expect(rhythmChoices(null, null)).toMatchObject({ value: null, said: 'Off' })
    expect(rhythmChoices('1m', null)).toMatchObject({ value: '1m', said: 'Every month' })
  })

  it('says when you were last in touch, or that you were not yet', () => {
    expect(lastWords('2026-09-03', '2026-10-22')).toBe('Last in touch Sep 3')
    expect(lastWords(null, '2026-10-22')).toBe('Not in touch yet')
  })
})
