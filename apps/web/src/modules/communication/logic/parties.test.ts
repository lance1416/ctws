import { describe, expect, it } from 'vitest'
import { isFullAddress, reRole, relatedOrgs, type FormParty } from './parties'

const lena: FormParty = {
  type: 'person',
  id: 'p1' as never,
  name: 'Lena',
  role: 'to',
  address: null,
}
const james: FormParty = {
  type: 'person',
  id: 'p2' as never,
  name: 'James',
  role: 'cc',
  address: null,
}
const acme: FormParty = { type: 'organisation', id: 'o1' as never, name: 'Acme', role: null }
const kim: FormParty = { type: 'address', address: 'kim@x.io', role: 'bcc' }
const roles = (ps: FormParty[]) => ps.map((p) => p.role)

describe('reRole', () => {
  it('drops every role off an email', () => {
    expect(roles(reRole([lena, james, kim], 'sent', 'call'))).toEqual([null, null, null])
  })

  it('makes those with none To on a sent email, keeping Cc, Bcc and a related organisation', () => {
    const called = [lena, james, acme, kim].map((p) => ({ ...p, role: null }))
    expect(roles(reRole(called, 'sent', 'email'))).toEqual(['to', 'to', null, 'to'])
    expect(roles(reRole([lena, james, acme, kim], 'sent', 'email'))).toEqual([
      'to',
      'cc',
      null,
      'bcc',
    ])
  })

  it('gives a received email one From and no Bcc', () => {
    expect(roles(reRole([lena, james, acme, kim], 'received', 'email'))).toEqual([
      'from',
      'cc',
      null,
      'cc',
    ])
    const two = reRole(
      [
        { ...lena, role: 'from' },
        { ...james, role: 'from' },
      ],
      'received',
      'email',
    )
    expect(roles(two)).toEqual(['from', 'to'])
  })

  it('turns From into To when it is sent instead', () => {
    expect(roles(reRole([{ ...lena, role: 'from' }], 'sent', 'email'))).toEqual(['to'])
  })
})

describe('relatedOrgs', () => {
  it('adds where a person works now, once, with no role', () => {
    const at = [{ organisationId: 'o1' as never, organisationName: 'Acme', to: null }]
    const once = relatedOrgs([lena], at)
    expect(once).toEqual([lena, acme])
    expect(relatedOrgs(once, at)).toEqual(once)
  })
})

describe('isFullAddress', () => {
  it('knows a whole address from a name being typed', () => {
    expect(isFullAddress('j.okoro@acme.com')).toBe(true)
    expect(isFullAddress('j.okoro@')).toBe(false)
    expect(isFullAddress('James')).toBe(false)
  })
})
