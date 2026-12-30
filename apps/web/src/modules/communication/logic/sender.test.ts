import type { NamedParty } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { senderOf } from './sender'

const address = (name: string, role: NamedParty['role']): NamedParty => ({
  type: 'address',
  address: `${name}@example.com`,
  label: null,
  name,
  role,
})
const chloe = address('chloe', 'from')
const femi = address('femi', 'cc')
const acme: NamedParty = { type: 'organisation', id: 'o1', name: 'Acme', role: null }

describe('who wrote a message', () => {
  it('is its From, wherever they stand', () => {
    expect(senderOf({ channel: 'email', direction: 'received', parties: [femi, chloe] })).toBe(
      chloe,
    )
    expect(senderOf({ channel: 'email', direction: 'sent', parties: [femi] })).toBe('you')
  })

  it('is the first one of a call, which has no roles', () => {
    const called = { ...chloe, role: null }
    expect(senderOf({ channel: 'email', direction: 'received', parties: [called, acme] })).toBe(
      called,
    )
    expect(senderOf({ channel: 'email', direction: 'received', parties: [acme] })).toBe(acme)
  })

  it('is never someone in To or Cc, nor me', () => {
    expect(senderOf({ channel: 'email', direction: 'received', parties: [femi] })).toBeNull()
    expect(senderOf({ channel: 'email', direction: 'received', parties: [] })).toBeNull()
  })

  it('is nobody sending, met in person: whom it was with, whatever the row keeps', () => {
    const lena = { ...chloe, role: null }
    for (const direction of ['sent', 'received'] as const) {
      expect(senderOf({ channel: 'in_person', direction, parties: [lena] })).toBe(lena)
    }
  })
})
