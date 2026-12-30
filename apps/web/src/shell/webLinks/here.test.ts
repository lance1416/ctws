import { describe, expect, it } from 'vitest'
import { thingHere } from './here'

const ID = '0190a7c2-6f00-7000-8000-000000000001'
const HERE = 'https://ctws.example'

describe('an address of a thing in this app', () => {
  it('is that thing', () => {
    expect(thingHere(`${HERE}/people/${ID}`, HERE)).toEqual({ type: 'person', id: ID })
  })

  it.each([
    ['on another host', `https://elsewhere.example/people/${ID}`],
    ['on another port', `https://ctws.example:8443/people/${ID}`],
    ['of one date of a meeting', `${HERE}/meetings/${ID}?at=2026-01-02T09:00`],
    ['of a list', `${HERE}/people`],
    ['that is none', 'nonsense'],
  ])('is a web link %s', (_, url) => {
    expect(thingHere(url, HERE)).toBeNull()
  })
})
