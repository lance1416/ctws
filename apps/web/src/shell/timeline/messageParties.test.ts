import { describe, expect, it } from 'vitest'
import { messageParties } from './messageParties'

const said = (...asked: Parameters<typeof messageParties>) =>
  messageParties(...asked).map((l) => `${l.word} ${l.people.map((p) => p.name).join(', ')}`)
const p = (name: string, role: string | null, type = 'person') => ({ type, name, role })

describe('messageParties', () => {
  it('says each role on an email apart, From, To, Cc, Bcc, in that order', () => {
    expect(
      said('email', [p('Lena Fischer', 'to'), p('James Okoro', 'cc'), p('Ana Ruiz', 'to')]),
    ).toEqual(['To Lena Fischer, Ana Ruiz', 'Cc James Okoro'])
    expect(said('email', [p('Kim', 'bcc'), p('Lena', 'from')])).toEqual(['From Lena', 'Bcc Kim'])
  })

  it('leaves out an organisation that came along with a person', () => {
    expect(said('email', [p('Lena', 'to'), p('Acme', null, 'organisation')])).toEqual(['To Lena'])
  })

  it('says With for someone an email does not place', () => {
    expect(said('email', [p('Lena', 'to'), p('Kim', null)])).toEqual(['To Lena', 'With Kim'])
  })

  it('says With on a call, a message or a meeting', () => {
    expect(said('call', [p('Lena', null), p('Acme', null, 'organisation')])).toEqual(['With Lena'])
    expect(said('call', [p('Acme', null, 'organisation')])).toEqual(['With Acme'])
  })
})
