import { describe, expect, it } from 'vitest'
import {
  createCommunicationBody,
  emailAddress,
  MAX_PARTIES,
  otherPartyOf,
  partyProblem,
  replyParties,
  threadListQuery,
  type PartyRole,
  type ThreadListQuery,
} from './communication'

const person = (id: string, role: PartyRole | null = null) => ({
  type: 'person' as const,
  id,
  role,
})
const org = (id: string, role: PartyRole | null = null) => ({
  type: 'organisation' as const,
  id,
  role,
})
const roles = (list: { id: string; role: PartyRole | null }[]) => list.map((p) => [p.id, p.role])

describe('partyProblem', () => {
  const of = (direction: 'sent' | 'received', parties: ReturnType<typeof person>[]) =>
    partyProblem({ direction, channel: 'email', parties })?.path ?? null

  it('wants a To on a sent email, and no From', () => {
    expect(of('sent', [person('a', 'to'), person('b', 'bcc')])).toBeNull()
    expect(of('sent', [person('a', 'cc')])).toBe('parties')
    expect(of('sent', [person('a', 'to'), person('b', 'from')])).toBe('parties')
  })

  it('wants one From on a received email, and no Bcc', () => {
    expect(of('received', [person('a', 'from'), person('b', 'cc')])).toBeNull()
    expect(of('received', [person('a', 'to')])).toBe('parties')
    expect(of('received', [person('a', 'from'), person('b', 'bcc')])).toBe('parties')
  })

  it('refuses roles on anything but an email, and meAs on anything but a received one', () => {
    const call = { direction: 'sent' as const, channel: 'call' as const }
    expect(partyProblem({ ...call, parties: [person('a')] })).toBeNull()
    expect(partyProblem({ ...call, parties: [person('a', 'to')] })?.path).toBe('parties')
    const sent = { direction: 'sent' as const, channel: 'email' as const }
    expect(partyProblem({ ...sent, parties: [person('a', 'to')], meAs: 'cc' })?.path).toBe('meAs')
  })
})

describe('replyParties', () => {
  const email = (direction: 'sent' | 'received') => ({ direction, channel: 'email' as const })

  it('answers what I sent from its first To, keeps Cc and drops Bcc', () => {
    const sent = [person('lena', 'to'), person('james', 'cc'), person('tom', 'bcc'), org('acme')]
    expect(roles(replyParties({ direction: 'sent', parties: sent }, email('received')))).toEqual([
      ['lena', 'from'],
      ['james', 'cc'],
      ['acme', null],
    ])
  })

  it('answers what I received back to its From and To', () => {
    const got = [person('priya', 'from'), person('mira', 'to'), person('james', 'cc')]
    expect(roles(replyParties({ direction: 'received', parties: got }, email('sent')))).toEqual([
      ['priya', 'to'],
      ['mira', 'to'],
      ['james', 'cc'],
    ])
  })

  it('gives roles to a reply by email to a call, and none to a call about an email', () => {
    const call = [person('lena'), org('acme')]
    expect(roles(replyParties({ direction: 'sent', parties: call }, email('received')))).toEqual([
      ['lena', 'from'],
      ['acme', null],
    ])
    const to = { direction: 'sent' as const, channel: 'call' as const }
    const got = [person('lena', 'from')]
    expect(roles(replyParties({ direction: 'received', parties: got }, to))).toEqual([
      ['lena', null],
    ])
  })
})

describe('otherPartyOf', () => {
  it('is the first To of a sent one, counting the other To people', () => {
    const row = otherPartyOf('sent', [
      person('lena', 'to'),
      person('mira', 'to'),
      person('james', 'cc'),
      person('tom', 'bcc'),
      org('acme'),
    ])
    expect([row.party?.id, row.more, row.moreCc]).toEqual(['lena', 1, 0])
  })

  it('says "+N cc" only when everyone else is in Cc', () => {
    const row = otherPartyOf('sent', [person('lena', 'to'), person('james', 'cc'), org('acme')])
    expect([row.party?.id, row.more, row.moreCc]).toEqual(['lena', 0, 1])
  })

  it('is the From of a received one, folding the rest into "+N"', () => {
    const row = otherPartyOf('received', [
      person('mira', 'to'),
      person('priya', 'from'),
      person('james', 'cc'),
    ])
    expect([row.party?.id, row.more, row.moreCc]).toEqual(['priya', 2, 0])
  })

  it('is an organisation when nobody came along with it, and no one when nobody is left', () => {
    expect(otherPartyOf('received', [org('morrow', 'from')]).party?.id).toBe('morrow')
    expect(otherPartyOf('sent', [person('lena'), org('acme')]).party?.id).toBe('lena')
    expect(otherPartyOf('sent', []).party).toBeNull()
  })
})

describe('the create body', () => {
  const id = '00000000-0000-4000-8000-000000000001'

  it('takes an address that is not in CTWS as a party', () => {
    const body = {
      direction: 'received',
      channel: 'email',
      parties: [{ type: 'address', address: 'recruiting@stripe.com', role: 'from' }],
    }
    expect(createCommunicationBody.safeParse(body).success).toBe(true)
  })

  it('trims an address and checks that it is one', () => {
    expect(emailAddress.parse(' a@b.co ')).toBe('a@b.co')
    expect(emailAddress.safeParse('a@b').success).toBe(false)
  })

  it(`takes at most ${MAX_PARTIES} parties`, () => {
    const many = Array.from({ length: MAX_PARTIES + 1 }, (_, i) => ({
      type: 'address',
      address: `a${i}@b.co`,
      role: 'to',
    }))
    const body = { direction: 'sent', channel: 'email', parties: many }
    expect(createCommunicationBody.safeParse(body).success).toBe(false)
  })

  it('refuses a sent email with nobody in To', () => {
    const body = { direction: 'sent', channel: 'email', parties: [{ type: 'person', id }] }
    expect(createCommunicationBody.safeParse(body).success).toBe(false)
  })
})

describe('the thread list query', () => {
  const id = '00000000-0000-4000-8000-000000000001'

  it('reads a party by type and id, or by address', () => {
    const asked: ThreadListQuery = { with: `person:${id}`, as: 'cc' }
    expect(threadListQuery.parse(asked).with).toEqual({
      type: 'person',
      id,
    })
    expect(threadListQuery.parse({ with: 'address:a@b.co' }).with).toEqual({
      type: 'address',
      address: 'a@b.co',
    })
  })

  it('refuses a party it cannot read, and a role with no party', () => {
    expect(threadListQuery.safeParse({ with: 'person:x' }).success).toBe(false)
    expect(threadListQuery.safeParse({ with: id }).success).toBe(false)
    expect(threadListQuery.safeParse({ as: 'to' }).success).toBe(false)
  })
})
