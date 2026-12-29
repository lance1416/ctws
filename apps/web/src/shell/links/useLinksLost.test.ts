import { describe, expect, it } from 'vitest'
import { linksLostWords } from './useLinksLost'

const bare = { note: null }
const told = { note: 'Met at the fair' }

describe('linksLostWords', () => {
  it('counts the links, and those with a line of why', () => {
    expect(linksLostWords([], 'Its')).toBe('')
    expect(linksLostWords([bare], 'Its')).toBe(' Its 1 link goes.')
    expect(linksLostWords([told], 'Their')).toBe(' Their 1 link goes, with its line of why.')
    expect(linksLostWords([bare, bare], 'Its')).toBe(' Its 2 links go.')
    expect(linksLostWords([bare, told, bare], 'Its')).toBe(' Its 3 links go, 1 with a line of why.')
    expect(linksLostWords([told, told], 'Its')).toBe(' Its 2 links go, with their lines of why.')
  })
})
