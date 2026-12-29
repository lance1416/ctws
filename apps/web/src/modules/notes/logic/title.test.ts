import { describe, expect, it } from 'vitest'
import { noteTitle } from './title'

const note = (over: object) => ({ title: null, body: '', anchor: null, day: null, ...over })
const named = (over: object) => noteTitle(note(over), '2026-12-23')

describe('noteTitle', () => {
  it('is the title, else the first line said plainly, else what it hangs on', () => {
    expect(named({ title: 'Onsite prep' })).toBe('Onsite prep')
    expect(named({ body: '\n## Updates\n- one' })).toBe('Updates')
    expect(named({ body: '- **Ask** about the SDK' })).toBe('Ask about the SDK')
    expect(named({ body: '- [ ] Call the bank' })).toBe('Call the bank')
    expect(named({ body: '2. Second thing' })).toBe('Second thing')
    expect(named({ body: '> 1) [x] Ship `snake_case_name`' })).toBe('Ship snake_case_name')
    expect(named({ body: '- [ ]\nWords' })).toBe('Words')
    const mention = '[@Mira](ctws://person/0199f0d6-0000-7000-8000-000000000001)'
    expect(named({ body: `Met ${mention} at [the café](https://x.com/a_b)` })).toBe(
      'Met @Mira at the café',
    )
    expect(
      named({ anchor: { type: 'meeting', id: 'x', occurrenceId: null, title: 'Intro call' } }),
    ).toBe('Notes on Intro call')
    expect(named({})).toBe('Empty note')
  })
})

describe('a meeting note', () => {
  const anchor = {
    type: 'meeting',
    id: 'x',
    occurrenceId: '2026-10-19T09:00',
    title: 'Atlas weekly',
  }

  it('is called by its meeting and that day, its headings not taken for a name', () => {
    expect(named({ anchor, body: '## Updates\n- one' })).toBe('Atlas weekly, Oct 19')
  })

  it('keeps a title of its own', () => {
    expect(named({ anchor, title: 'Hiring plan', body: '## Updates' })).toBe('Hiring plan')
  })

  it('of a day’s note is the date, with the year when it is not this one', () => {
    expect(noteTitle(note({ day: '2026-10-22', title: 'x' }), '2026-12-23')).toBe(
      'Notes on Thursday, October 22',
    )
    expect(noteTitle(note({ day: '2025-10-22' }), '2026-12-23')).toBe(
      'Notes on Wednesday, October 22, 2025',
    )
  })

  it('adds the day it was of to a note whose meeting was deleted', () => {
    expect(named({ body: '# Progress', heldAt: '2026-12-07T08:30:00.000Z' })).toBe(
      'Progress, Dec 7',
    )
  })
})
