import { afterEach, describe, expect, it, vi } from 'vitest'
import { onServerClock, serverNow, setServerNow } from './serverClock'

afterEach(() => {
  vi.useRealTimers()
})

describe('the server clock', () => {
  it('runs from the server’s present, and says when that moves', () => {
    let heard = 0
    const stop = onServerClock(() => heard++)
    // The browser's clock, three days ahead of the server's.
    vi.useFakeTimers({ now: new Date('2026-10-21T12:00:00Z') })
    setServerNow('2026-10-18T09:24:00Z')
    expect(serverNow()).toEqual(new Date('2026-10-18T09:24:00Z'))
    expect(heard).toBe(1)
    vi.advanceTimersByTime(90_000)
    expect(serverNow()).toEqual(new Date('2026-10-18T09:25:30Z'))
    // The same present again, give or take the network: nothing to redraw.
    setServerNow('2026-10-18T09:25:30.300Z')
    expect(heard).toBe(1)
    stop()
    setServerNow(new Date().toISOString())
  })
})
