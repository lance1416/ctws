import type { WorkspaceId } from '@ctws/contracts'
import { beforeEach, describe, expect, it, vi } from 'vitest'

/** A page just loaded, on what the tab's storage holds; null when the browser refuses it. */
async function page(kept: Storage | null, pathname = '/') {
  vi.resetModules()
  vi.stubGlobal('window', {
    location: { pathname },
    get sessionStorage() {
      if (!kept) throw new Error('refused')
      return kept
    },
  })
  const drafts = await import('./drafts')
  const forget = vi.fn()
  const stop = drafts.heldForAccount(forget)
  return { ...drafts, forget, stop }
}

function storage(): Storage {
  const held: Record<string, string> = {}
  const on = (name: string, value: unknown) =>
    Object.defineProperty(held, name, { value, enumerable: false })
  on('getItem', (key: string) => held[key] ?? null)
  on('setItem', (key: string, value: string) => void (held[key] = value))
  on('removeItem', (key: string) => void delete held[key])
  return held as unknown as Storage
}

describe('whose drafts they are', () => {
  beforeEach(() => vi.unstubAllGlobals())

  it.each([
    ['kept for the tab', storage],
    ['in a browser that keeps nothing', () => null],
  ])('%s: another account’s go, the same one’s stay', async (_, make) => {
    const p = await page(make())
    p.draftsAre('a')
    p.draftsAre('a')
    expect(p.forget).not.toHaveBeenCalled()
    p.draftsAre('b')
    expect(p.forget).toHaveBeenCalledTimes(1)
    p.forgetDrafts()
    expect(p.forget).toHaveBeenCalledTimes(2)
    p.stop()
    p.draftsAre('c')
    expect(p.forget).toHaveBeenCalledTimes(2)
  })

  it('a form’s values go with its account, after a reload too', async () => {
    const kept = storage()
    const before = await page(kept)
    before.draftsAre('a')
    before.keepDraft('task', { title: 'Mine' })
    const after = await page(kept)
    after.draftsAre('a')
    expect(after.keptDraft('task')).toEqual({ title: 'Mine' })
    after.draftsAre('b')
    expect(after.keptDraft('task')).toBeUndefined()
  })

  it('signing out on one workspace’s page lets go of those of every workspace', async () => {
    const TEAM = '/t/0190a7c2-6f00-7000-8000-00000000000a'
    const kept = storage()
    const own = await page(kept)
    own.draftsAre('a')
    own.keepDraft('task', { title: 'Mine' })
    const ofTeam = await page(kept, TEAM)
    ofTeam.draftsAre('a')
    ofTeam.keepDraft('task', { title: 'Ours' })
    expect(ofTeam.draftKeys('task')).toEqual(['task'])

    const back = await page(kept)
    expect(back.keptDraft('task')).toEqual({ title: 'Mine' })
    back.forgetDrafts()
    expect((await page(kept)).keptDraft('task')).toBeUndefined()
    expect((await page(kept, TEAM)).keptDraft('task')).toBeUndefined()
  })
})

describe('words handed to another workspace', () => {
  const T = '0190a7c2-6f00-7000-8000-00000000000a' as WorkspaceId
  const OTHER = '0190a7c2-6f00-7000-8000-00000000000b' as WorkspaceId
  beforeEach(() => vi.unstubAllGlobals())

  it('are there on that team’s page, and on no other', async () => {
    const kept = storage()
    expect((await page(kept)).handDraft(T, 'note:new', { title: 'The keeper' })).toBe(true)
    expect((await page(kept)).keptDraft('note:new')).toBeUndefined()
    expect((await page(kept, `/t/${OTHER}/`)).keptDraft('note:new')).toBeUndefined()
    expect((await page(kept, `/t/${T}/`)).keptDraft('note:new')).toEqual({ title: 'The keeper' })
  })

  it('are not there any more once they are taken back', async () => {
    const kept = storage()
    const { handDraft } = await page(kept)
    handDraft(T, 'note:new', { title: 'The keeper' })
    handDraft(T, 'note:new', null)
    expect((await page(kept, `/t/${T}/`)).keptDraft('note:new')).toBeUndefined()
  })

  it('says so when the browser keeps nothing', async () => {
    expect((await page(null)).handDraft(T, 'note:new', { title: 'The keeper' })).toBe(false)
  })
})
