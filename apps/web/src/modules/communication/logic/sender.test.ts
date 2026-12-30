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
    expect(senderOf({ direction: 'received', parties: [femi, chloe] })).toBe(chloe)
    expect(senderOf({ direction: 'sent', parties: [femi] })).toBe('you')
  })

  it('is the first one of a call, which has no roles', () => {
    const called = { ...chloe, role: null }
    expect(senderOf({ direction: 'received', parties: [called, acme] })).toBe(called)
    expect(senderOf({ direction: 'received', parties: [acme] })).toBe(acme)
  })

  it('is never someone in To or Cc, nor me', () => {
    expect(senderOf({ direction: 'received', parties: [femi] })).toBeNull()
    expect(senderOf({ direction: 'received', parties: [] })).toBeNull()
  })
})
