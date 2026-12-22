import { describe, expect, it } from 'vitest'
import { messageParties } from './messageParties'

const p = (name: string, role: string | null, type = 'person') => ({ type, name, role })

describe('messageParties', () => {
  it('says each role on an email apart, From, To, Cc, Bcc, in that order', () => {
    expect(
      messageParties('email', [
        p('Lena Fischer', 'to'),
        p('James Okoro', 'cc'),
        p('Ana Ruiz', 'to'),
      ]),
    ).toEqual(['To Lena Fischer, Ana Ruiz', 'Cc James Okoro'])
    expect(messageParties('email', [p('Kim', 'bcc'), p('Lena', 'from')])).toEqual([
      'From Lena',
      'Bcc Kim',
    ])
  })

  it('leaves out an organisation that came along with a person', () => {
    expect(messageParties('email', [p('Lena', 'to'), p('Acme', null, 'organisation')])).toEqual([
      'To Lena',
    ])
  })

  it('says With on a call, a message or a meeting', () => {
    expect(messageParties('call', [p('Lena', null), p('Acme', null, 'organisation')])).toEqual([
      'With Lena',
    ])
    expect(messageParties('call', [p('Acme', null, 'organisation')])).toEqual(['With Acme'])
  })
})
