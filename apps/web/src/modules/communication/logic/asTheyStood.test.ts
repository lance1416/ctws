import { describe, expect, it } from 'vitest'
import { asTheyStood } from './asTheyStood'
import type { FormParty } from './parties'

const at = (address: string, role: FormParty['role'] = null): FormParty => ({
  type: 'address',
  address,
  role,
})
const roles = (parties: readonly FormParty[]) =>
  parties.map((p) => `${p.type === 'address' ? p.address : p.id} ${p.role}`)

describe('those on a message as a change is taken back', () => {
  const were = [at('ann', 'from'), at('ben', 'cc')]

  it('stand where they stood, one added since beside them', () => {
    const now = [at('new'), at('ben'), at('ann')]
    expect(roles(asTheyStood(now, were, 'received', 'email'))).toEqual([
      'new to',
      'ben cc',
      'ann from',
    ])
  })

  it('still have one From when the one it was from has gone since', () => {
    expect(roles(asTheyStood([at('new'), at('ben')], were, 'received', 'email'))).toEqual([
      'new from',
      'ben cc',
    ])
  })

  it('are in To when no place was known', () => {
    expect(roles(asTheyStood([at('ann')], [at('ann')], 'sent', 'email'))).toEqual(['ann to'])
  })

  it('have no place off an email', () => {
    expect(roles(asTheyStood([at('ann', 'to')], [at('ann')], 'sent', 'call'))).toEqual(['ann null'])
  })
})

describe('a received email that named no sender', () => {
  it('is given none as a change is taken back', () => {
    const were = [at('ann'), at('ben')]
    expect(roles(asTheyStood([at('ann'), at('ben')], were, 'received', 'email'))).toEqual([
      'ann to',
      'ben to',
    ])
  })
})
