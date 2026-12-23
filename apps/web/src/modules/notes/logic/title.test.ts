import { describe, expect, it } from 'vitest'
import { noteTitle } from './title'

const note = (over: object) => ({ title: null, body: '', anchor: null, day: null, ...over })
const named = (over: object) => noteTitle(note(over), '2026-12-23')

describe('noteTitle', () => {
  it('is the title, else the first line said plainly, else what it hangs on', () => {
    expect(named({ title: 'Onsite prep' })).toBe('Onsite prep')
    expect(named({ body: '\n## Updates\n- one' })).toBe('Updates')
    expect(named({ body: '- **Ask** about the SDK' })).toBe('Ask about the SDK')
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
})
