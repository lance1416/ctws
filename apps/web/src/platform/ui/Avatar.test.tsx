import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { Avatar, photoToShow } from './Avatar'

describe('an avatar', () => {
  it('is the photo while it has one, else the initials', () => {
    expect(renderToStaticMarkup(<Avatar initials="LF" photo="p1" />)).toMatch(/<img[^>]*p1/)
    expect(renderToStaticMarkup(<Avatar initials="LF" />)).toContain('LF')
  })

  it('falls back to the initials for the photo that failed, and tries a new one', () => {
    expect(photoToShow('p1', null)).toBe('p1')
    expect(photoToShow('p1', 'p1')).toBeNull()
    expect(photoToShow('p2', 'p1')).toBe('p2')
    expect(photoToShow(null, null)).toBeNull()
  })
})
