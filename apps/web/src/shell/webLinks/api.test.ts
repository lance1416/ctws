import { QueryClient } from '@tanstack/react-query'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { followable, hostPath, type WebLinkOwner, webLinksQuery } from './api'

afterEach(() => vi.unstubAllGlobals())

describe('webLinksQuery', () => {
  it('asks by kind and id, whatever else the thing carries', async () => {
    const asked = vi.fn(async (_url: string) => Response.json({ resources: [] }))
    vi.stubGlobal('fetch', asked)
    const id = '0190a000-0000-7000-8000-000000000001'
    const thing = { type: 'project', id, title: 'Atlas' } as unknown as WebLinkOwner
    expect(await new QueryClient().fetchQuery(webLinksQuery(thing))).toEqual([])
    expect(asked.mock.calls[0]![0]).toMatch(new RegExp(`/resources\\?type=project&id=${id}$`))
  })
})

describe('followable', () => {
  it('follows an http(s) address and nothing else', () => {
    expect(followable('https://docs.google.com/document/d/a')).toBe(
      'https://docs.google.com/document/d/a',
    )
    expect(followable('http://example.com')).toBe('http://example.com')
    expect(followable('javascript:alert(1)')).toBeUndefined()
    expect(followable('data:text/html,hi')).toBeUndefined()
    expect(followable('')).toBeUndefined()
  })
})

it('shows where an address points, and no part of it turned round', () => {
  expect(hostPath('https://away.invalid/%E4%BF%A1')).toBe('away.invalid/信')
  expect(hostPath('https://away.invalid/%E2%80%AEmoc.knab')).toBe('away.invalid/%E2%80%AEmoc.knab')
})
