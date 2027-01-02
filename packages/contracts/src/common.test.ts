import { describe, expect, it } from 'vitest'
import { nameText, oneLine, titleText } from './common'
import { teamName } from './team'

describe('a line that stands among the app’s own words', () => {
  it.each([
    ['an override', 'Turned \u202egnp.exe', 'Turned gnp.exe'],
    ['an isolate that is never closed', '\u2067Mira', 'Mira'],
    ['one that hides the space at the end', 'Mira \u202c', 'Mira'],
  ])('loses %s', (_what, typed, kept) => {
    for (const field of [titleText, nameText, teamName]) expect(field.parse(typed)).toBe(kept)
  })

  it('is refused when nothing else is in it', () => {
    expect(nameText.safeParse('\u202e\u2066').success).toBe(false)
  })

  it('keeps what Arabic, Hebrew and emoji are written with', () => {
    for (const name of ['مها\u200f', 'נועה', '👩\u200d💻']) expect(nameText.parse(name)).toBe(name)
  })

  it('has a limit, which a hundred thousand letters are over', () => {
    expect(oneLine(3).safeParse('abc').success).toBe(true)
    expect(titleText.safeParse('a'.repeat(100_000)).success).toBe(false)
  })
})
