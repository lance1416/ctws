import { describe, expect, it } from 'vitest'
import { follow, lineGone } from './follow'

/** Where the `|` in `was` is once the text is `now`, shown the same way. */
const after = (was: string, now: string) => {
  const at = follow(was.replace('|', ''), now, was.indexOf('|'))
  return `${now.slice(0, at)}|${now.slice(at)}`
}

describe('a cursor in a text that changed elsewhere', () => {
  it('stays in its word when lines above it come or go', () => {
    expect(after('Ask| Sakura\nPack', 'Call\nAsk Sakura\nPack')).toBe('Call\nAsk| Sakura\nPack')
    expect(after('Call\nAsk| Sakura', 'Ask Sakura')).toBe('Ask| Sakura')
  })

  it('goes with its text when another is put ahead of it, though both begin alike', () => {
    expect(after('# Plan|\nB', '# Plan\nA\n\n# Plan\nB')).toBe('# Plan\nA\n\n# Plan|\nB')
  })

  it('stays when the text changed on both sides of it', () => {
    expect(after('One\nAsk| Sakura\nPack', 'Zero\nOne\nAsk Sakura\nPack twice')).toBe(
      'Zero\nOne\nAsk| Sakura\nPack twice',
    )
  })

  it('stays at the start of its line, whatever is put above', () => {
    expect(after('|none\nx', 'new\nnone\nx')).toBe('new\n|none\nx')
  })

  it('stays in its word when its own line changed, before it or after', () => {
    expect(after('Ask Sak|ura', 'Please ask Sakura')).toBe('Please ask Sak|ura')
    expect(after('a\nAsk Sak|ura\nb', 'z\na\nAsk Sakura today\nc')).toBe(
      'z\na\nAsk Sak|ura today\nc',
    )
  })

  it('keeps to its own of two lines that read the same', () => {
    expect(after('- a\n- b\n- a|', '- c\n- a\n- b\n- a')).toBe('- c\n- a\n- b\n- a|')
    expect(after('- a|\n- b\n- a', '- a\n- b\n- a\n- c')).toBe('- a|\n- b\n- a\n- c')
  })

  it('is in the text still when its line is gone, or all of it', () => {
    expect(after('One\nTwo|\nThree', 'One\nThree')).toBe('One\n|Three')
    expect(after('One\nTwo|', 'One')).toBe('One|')
    expect(after('One|', '')).toBe('|')
  })
})

describe('a line that is gone', () => {
  const gone = (was: string, now: string) => lineGone(was.replace('|', ''), now, was.indexOf('|'))

  it('is one taken out, first, last or between', () => {
    expect(gone('ab|cd\nefgh\nijkl', 'efgh\nijkl')).toBe(true)
    expect(gone('abcd\nef|gh\nijkl', 'abcd\nijkl')).toBe(true)
    expect(gone('abcd\nefgh\nijkl|', 'abcd\nefgh')).toBe(true)
  })

  it('is not one next to it, one changed, or one moved down', () => {
    expect(gone('abcd\nefgh\n|ijkl', 'abcd\nijkl')).toBe(false)
    expect(gone('ab|cd\nefgh\nijkl', 'abcd\nijkl')).toBe(false)
    expect(gone('abcd\nef|gh\nijkl', 'abcd\nefXgh\nijkl')).toBe(false)
    expect(gone('ab|cd\nefgh', 'new\nabcd\nefgh')).toBe(false)
  })
})
