import { afterEach, describe, expect, it, vi } from 'vitest'

const ID = '0190a7c2-6f00-7000-8000-000000000001'
const TEAM = '/t/0190a7c2-6f00-7000-8000-00000000000a'
const OTHER = '/t/0190a7c2-6f00-7000-8000-00000000000b'
const HERE = 'https://ctws.example'

/** What a page at `pathname` takes an address for. */
async function thingHere(url: string, pathname = '/') {
  vi.resetModules()
  vi.stubGlobal('window', { location: { pathname } })
  return (await import('./here')).thingHere(url, HERE)
}
afterEach(() => vi.unstubAllGlobals())

describe('an address of a thing in this app', () => {
  it('is that thing', async () => {
    expect(await thingHere(`${HERE}/people/${ID}`)).toEqual({ type: 'person', id: ID })
  })

  it('is that thing on a team’s page, when it is of that team', async () => {
    const task = { type: 'task', id: ID }
    expect(await thingHere(`${HERE}${TEAM}/tasks/${ID}`, `${TEAM}/tasks`)).toEqual(task)
    expect(await thingHere(`${HERE}${TEAM}/today?task=${ID}`, TEAM)).toEqual(task)
  })

  it.each([
    ['on another host', `https://elsewhere.example/people/${ID}`],
    ['on another port', `https://ctws.example:8443/people/${ID}`],
    ['of one date of a meeting', `${HERE}/meetings/${ID}?at=2026-01-02T09:00`],
    ['of a list', `${HERE}/people`],
    ['that is none', 'nonsense'],
    ['of a team', `${HERE}${TEAM}/tasks/${ID}`],
    ['of a task open on a team’s page', `${HERE}${TEAM}/today?task=${ID}`],
  ])('is a web link %s', async (_, url) => {
    expect(await thingHere(url)).toBeNull()
  })

  it.each([
    ['a private thing', `${HERE}/tasks/${ID}`],
    ['a task open on a private page', `${HERE}/today?task=${ID}`],
    ['another team’s thing', `${HERE}${OTHER}/tasks/${ID}`],
  ])('is a web link on a team’s page: %s', async (_, url) => {
    expect(await thingHere(url, `${TEAM}/tasks`)).toBeNull()
  })
})
