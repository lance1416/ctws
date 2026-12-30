import { describe, expect, it } from 'vitest'
import {
  fromNamed,
  isFullAddress,
  reRole,
  reRow,
  relatedOrgs,
  settleTyped,
  stillHere,
  toBody,
  unreadWords,
  type FormParty,
} from './parties'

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
const idOf = (p: FormParty) => (p.type === 'address' ? p.address : p.id)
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

describe('words left in a box', () => {
  const org = 'o1' as never
  const known = { people: [], organisations: [{ id: org, name: 'Acme' }] }
  it('are taken when they say who, and named when they do not', () => {
    expect(settleTyped({ cc: ' a@b.co ' }, [lena], known)).toEqual({
      parties: [lena, { type: 'address', address: 'a@b.co', role: 'cc' }],
      unknown: null,
    })
    expect(settleTyped({ with: 'acme' }, [], known).parties).toEqual([
      { type: 'organisation', id: org, name: 'Acme', role: null },
    ])
    // A call has no addresses, and two of one name are no one in particular.
    expect(settleTyped({ with: 'a@b.co' }, [], known).unknown).toEqual({
      row: 'with',
      words: 'a@b.co',
      hasMatch: false,
    })
    const two = { ...known, organisations: [...known.organisations, ...known.organisations] }
    expect(settleTyped({ to: 'Acme' }, [], two).unknown?.row).toBe('to')
  })

  it('are a new person when nobody has them, one for a name however often it is typed', () => {
    const { parties, unknown } = settleTyped({ with: ' Priya ' }, [], known)
    expect(unknown).toBeNull()
    expect(parties).toMatchObject([{ type: 'person', name: 'Priya', role: null, isNew: true }])
    expect(settleTyped({ with: 'priya' }, parties, known).parties).toEqual(parties)
    expect(toBody(parties[0]!)).toEqual({ type: 'person', id: idOf(parties[0]!), role: null })
  })

  it('are nobody new while someone fits them, or before it is known who there is', () => {
    expect(settleTyped({ to: 'Acm' }, [], known).unknown).toMatchObject({ hasMatch: true })
    const partial = { people: [], organisations: [], isPartial: true }
    expect(settleTyped({ to: 'Priya' }, [], partial).unknown).toMatchObject({ hasMatch: true })
  })

  it('say to pick someone only when there is someone', () => {
    const say = (typed: Parameters<typeof settleTyped>[0]) =>
      unreadWords(settleTyped(typed, [], known).unknown!)
    expect(say({ with: 'Acm' })).toBe('Pick “Acm” from the list, or clear it.')
    expect(say({ to: 'Acm' })).toBe('Pick “Acm” from the list, type a whole address, or clear it.')
    expect(say({ to: 'boss@' })).toBe('Type a whole address, or clear it.')
    expect(say({ with: 'boss@' })).toBe('Type a name, or clear it.')
  })

  it('follow a change of channel to a row there is', () => {
    expect(reRow({ to: 'a', bcc: 'b' }, 'received', 'email')).toEqual({ from: 'b', to: 'a' })
    expect(reRow({ cc: 'c' }, 'sent', 'call')).toEqual({ with: 'c' })
    expect(reRow({ cc: 'c' }, 'received', 'email')).toEqual({ cc: 'c' })
  })
})

describe('someone deleted since', () => {
  const chloe = {
    type: 'person' as const,
    id: 'p9',
    name: 'Chloe Byrne',
    role: 'from' as const,
    address: 'chloe@example.com',
    initials: 'CB',
    avatarId: null,
    org: null,
    deleted: true as const,
  }

  it('is held by the form as deleted, and sent back as they were', () => {
    expect(fromNamed(chloe)).toMatchObject({ name: 'Chloe Byrne', role: 'from', deleted: true })
    expect(toBody(fromNamed(chloe))).toEqual({
      type: 'person',
      id: 'p9',
      role: 'from',
      address: 'chloe@example.com',
    })
  })

  it('is not one a new message can be to', () => {
    const { deleted: _, ...here } = { ...chloe, id: 'p8' }
    expect(stillHere([chloe, here])).toEqual([here])
  })
})
