import type { MeResponse } from '@ctws/contracts'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const me = (over: Partial<MeResponse> = {}) =>
  ({ id: 'a', theme: 'system', vimKeys: false, ...over }) as MeResponse

const now = () => performance.timeOrigin + performance.now()

/** A page of its own: what it keeps in memory goes with a reload. */
const page = async () => {
  vi.resetModules()
  return import('./choices')
}

beforeEach(() => {
  vi.useFakeTimers({ now: new Date('2026-10-22T09:00:00Z') })
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', {
    getItem: (k: string) => kept.get(k) ?? null,
    setItem: (k: string, v: string) => void kept.set(k, v),
    removeItem: (k: string) => void kept.delete(k),
  })
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

test('a read begun before a choice landed does not put the old one back', async () => {
  const { choiceSent, withChoices } = await page()
  withChoices(me(), now())
  const readFrom = now()
  const answered = choiceSent({ theme: 'light' })
  expect(withChoices(me(), readFrom).me.theme).toBe('light')
  vi.advanceTimersByTime(10)
  answered(true)
  expect(withChoices(me(), readFrom)).toEqual({ me: me({ theme: 'light' }), again: null })
  // Read after it landed, the account is what the server says: another browser may have changed it.
  vi.advanceTimersByTime(10)
  expect(withChoices(me({ theme: 'dark' }), now()).me.theme).toBe('dark')
})

test('a page reloaded before the answer shows the choice and sends it again', async () => {
  const before = await page()
  before.withChoices(me(), now())
  before.choiceSent({ vimKeys: true })
  const after = await page()
  expect(after.withChoices(me(), now())).toEqual({
    me: me({ vimKeys: true }),
    again: { vimKeys: true },
  })
})

test('one left for over a minute, refused, or another account’s is not shown', async () => {
  const { choiceSent, withChoices } = await page()
  withChoices(me(), now())
  choiceSent({ theme: 'light' })(false)
  expect(withChoices(me(), now()).me.theme).toBe('system')
  choiceSent({ theme: 'light' })
  expect(withChoices(me({ id: 'b' as MeResponse['id'] }), now()).me.theme).toBe('system')
  withChoices(me(), now())
  choiceSent({ theme: 'light' })
  vi.advanceTimersByTime(60_001)
  expect((await page()).withChoices(me(), now())).toEqual({ me: me(), again: null })
})

test('of two quick choices the later one stands while the first is answered', async () => {
  const { choiceSent, withChoices } = await page()
  withChoices(me(), now())
  const first = choiceSent({ theme: 'light' })
  choiceSent({ theme: 'dark' })
  first(true)
  expect(withChoices(me({ theme: 'light' }), now()).me.theme).toBe('dark')
})

test('a refused choice goes back to what the server has, or to one made since', async () => {
  const { asKept, choiceSent, withChoices } = await page()
  const readFrom = now()
  withChoices(me(), readFrom)
  const first = choiceSent({ theme: 'light' })
  const second = choiceSent({ theme: 'dark' })
  first(false)
  expect(asKept({ theme: 'light' })).toEqual({ theme: 'dark' })
  second(false)
  expect(asKept({ theme: 'dark' })).toEqual({ theme: 'system' })
  // One that landed is the server's, also for a read begun before it did.
  vi.advanceTimersByTime(10)
  choiceSent({ vimKeys: true })(true)
  withChoices(me(), readFrom)
  choiceSent({ vimKeys: false })(false)
  expect(asKept({ vimKeys: false })).toEqual({ vimKeys: true })
})
