import { describe, expect, it } from 'vitest'
import { messageName, messageWay, untitledMessage, untitledThread } from './names'

const lena = { type: 'person', name: 'Lena Fischer', role: 'to' } as const

describe('what a message is called', () => {
  it('says which way it went in the words of its channel', () => {
    expect(messageWay('email', 'sent')).toBe('Sent')
    expect(messageWay('message', 'received')).toBe('Received')
    expect(messageWay('call', 'sent')).toBe('I called')
    expect(messageWay('call', 'received')).toBe('They called')
    // Met in person, nobody sent the other anything, whatever was kept of it.
    expect(messageWay('in_person', 'received')).toBe('Met')
  })

  it('is its subject when it has one', () => {
    const m = { channel: 'email', direction: 'sent', parties: [lena] } as const
    expect(messageName({ ...m, subject: 'Onsite dates' })).toBe('Onsite dates')
    expect(messageName({ ...m, subject: null })).toBe('Email with Lena')
  })

  it('is what it was and the first it was with, not a copied one', () => {
    const cc = { type: 'person', name: 'James Okoro', role: 'cc' } as const
    expect(
      messageName({ subject: null, channel: 'email', direction: 'sent', parties: [cc, lena] }),
    ).toBe('Email with Lena')
  })

  it('says a person’s first name, and any other name whole', () => {
    expect(untitledMessage('call', lena)).toBe('Call with Lena')
    expect(untitledMessage('in_person', { type: 'person', name: '陈思远' })).toBe('Met 陈思远')
    expect(untitledMessage('call', { type: 'organisation', name: 'Acme Studio' })).toBe(
      'Call with Acme Studio',
    )
    expect(untitledMessage('other', { type: 'address', address: 'a@b.example' })).toBe(
      'With a@b.example',
    )
  })

  it('is what it was alone when nobody is left on it', () => {
    expect(untitledMessage('in_person', null)).toBe('In person')
    expect(untitledMessage('email', null)).toBe('Email')
  })

  it('says many for a thread of texts', () => {
    expect(untitledMessage('message', lena)).toBe('Message with Lena')
    expect(untitledThread('message', lena)).toBe('Messages with Lena')
    expect(untitledThread('call', lena)).toBe('Call with Lena')
  })
})
