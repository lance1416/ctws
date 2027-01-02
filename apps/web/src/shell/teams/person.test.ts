import { idFrom, userId } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { personName, personShort } from './person'

const ME = idFrom(userId, '11111111-1111-4111-8111-111111111111')
const who = (name: string, n = '2') => ({
  id: idFrom(userId, `${n.repeat(8)}-1111-4111-8111-111111111111`),
  name,
  avatarId: null,
})

describe('a member by name', () => {
  it('is You for the reader, and nobody is said to be nobody', () => {
    expect(personName(who('Robin Hale', '1'), ME)).toBe('You')
    expect(personName(who('Maya Lindqvist'), ME)).toBe('Maya Lindqvist')
    expect(personName(null, ME)).toBe('No person')
  })

  it('in a row is the given name, and a Chinese name stays whole', () => {
    expect(personShort(who('Robin Hale', '1'), ME, [])).toBe('You')
    expect(personShort(who('Maya Lindqvist'), ME, [])).toBe('Maya')
    expect(personShort(who('苏晴'), ME, [])).toBe('苏晴')
    expect(personShort(who('Cher'), ME, [])).toBe('Cher')
    expect(personShort(null, ME, [])).toBe('No person')
  })

  it('in a row is the whole name where another member has the same given name', () => {
    const maya = who('Maya Lindqvist')
    const team = [who('Robin Hale', '1'), maya, who('maya Okafor', '3'), who('Robin Moss', '4')]
    expect(team.map((one) => personShort(one, ME, team))).toEqual([
      'You',
      'Maya Lindqvist',
      'maya Okafor',
      // The reader has that name too, though a page calls them "You".
      'Robin Moss',
    ])
    expect(personShort(maya, ME, [maya, who('Owen Park', '3')])).toBe('Maya')
  })
})
