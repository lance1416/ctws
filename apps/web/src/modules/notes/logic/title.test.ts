import { describe, expect, it } from 'vitest'
import { noteTitle } from './title'

const TODAY = '2026-10-31'
const note = (over: object) => ({ title: null, body: '', anchor: null, day: null, ...over })

describe('noteTitle', () => {
  it('is the title, else the first line said plainly, else what it hangs on', () => {
    expect(noteTitle(note({ title: 'Onsite prep' }), TODAY)).toBe('Onsite prep')
    expect(noteTitle(note({ body: '\n## Updates\n- one' }), TODAY)).toBe('Updates')
    expect(noteTitle(note({ body: '- **Ask** about the SDK' }), TODAY)).toBe('Ask about the SDK')
    expect(
      noteTitle(
        note({ anchor: { type: 'meeting', id: 'x', occurrenceId: null, title: 'Intro call' } }),
        TODAY,
      ),
    ).toBe('Notes on Intro call')
    expect(noteTitle(note({}), TODAY)).toBe('Empty note')
  })

  it('is its day for a day’s note, whatever is written', () => {
    expect(noteTitle(note({ day: '2026-10-22', body: 'A good one' }), TODAY)).toBe(
      'Notes on Thursday, October 22',
    )
    expect(noteTitle(note({ day: '2025-10-22' }), TODAY)).toBe(
      'Notes on Wednesday, October 22, 2025',
    )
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
    expect(noteTitle(note({ anchor, body: '## Updates\n- one' }), TODAY)).toBe(
      'Atlas weekly, Oct 19',
    )
  })

  it('keeps a title of its own', () => {
    expect(noteTitle(note({ anchor, title: 'Hiring plan', body: '## Updates' }), TODAY)).toBe(
      'Hiring plan',
    )
  })
})
