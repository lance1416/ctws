import { TRACED, type TracedAccount } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { aboutWords, accountWords, dayHead, TRACED_WORDS } from './signInWords'

const who = (name: string | null, email: string | null) =>
  ({ id: 'a', name, email }) as unknown as TracedAccount

describe('the words of the sign-ins', () => {
  it('has other words for each thing that was done', () => {
    expect(new Set(TRACED.map((what) => TRACED_WORDS[what])).size).toBe(TRACED.length)
  })

  it('calls an account by its name, then its e-mail, and the reader You', () => {
    expect(accountWords(who('Owen Park', 'owen@example.com'), 'b')).toBe('Owen Park')
    expect(accountWords(who(null, 'owen@example.com'), 'b')).toBe('owen@example.com')
    expect(accountWords(who(null, null), 'b')).toBe('Deleted account')
    expect(accountWords(who('Owen Park', 'owen@example.com'), 'a')).toBe('You')
  })

  it('heads a day by how near it is, with the year of another year', () => {
    const heads = ['2027-01-12', '2027-01-11', '2027-01-09', '2026-12-14']
    expect(heads.map((day) => dayHead(day, '2027-01-12'))).toEqual([
      'Today',
      'Yesterday',
      'Saturday, January 9',
      'Monday, December 14, 2026',
    ])
  })

  it('says that the oldest gave way only once they did', () => {
    const whole =
      'Sign-ins, passwords, invitations and teams of the last 90 days. Only the admin sees this page.'
    expect(aboutWords(false)).toBe(whole)
    expect(aboutWords(true)).toBe(
      `${whole} Some older ones may be gone: of each account this page keeps the newest 1,000 sign-ins, 1,000 sign-outs and 1,000 refused sign-ins, and of unknown accounts the newest 10,000 refused sign-ins.`,
    )
  })
})
