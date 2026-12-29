import { describe, expect, it } from 'vitest'
import { safeHref, siteTyped, siteWords } from './website'

describe('a website', () => {
  it('is typed as in an address bar', () => {
    expect(siteTyped(' monzo.com ')).toBe('https://monzo.com')
    expect(siteTyped('http://monzo.com')).toBe('http://monzo.com')
    expect(siteTyped('  ')).toBeNull()
  })

  it('is read without its scheme', () => {
    expect(siteWords('https://monzo.com/')).toBe('monzo.com')
    expect(siteWords('https://monzo.com/careers')).toBe('monzo.com/careers')
  })

  it('is a link only to an http address', () => {
    expect(safeHref('https://monzo.com')).toBe('https://monzo.com/')
    expect(safeHref('javascript:alert(1)')).toBeNull()
    expect(safeHref('monzo')).toBeNull()
  })
})
