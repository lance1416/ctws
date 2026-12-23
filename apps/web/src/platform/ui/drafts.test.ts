import { beforeEach, describe, expect, it, vi } from 'vitest'

/** A page just loaded, on what the tab's storage holds; null when the browser refuses it. */
async function page(kept: Storage | null) {
  vi.resetModules()
  vi.stubGlobal('window', {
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
})
