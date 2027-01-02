import { idFrom, type TeamMember, userId } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { membersNamed } from './members'

const member = (n: number, name: string, timezone = 'Europe/London'): TeamMember => ({
  id: idFrom(userId, `0199f1a2-0000-7000-8000-00000000000${n}`),
  name,
  avatarId: null,
  role: 'member',
  timezone,
  joinedAt: '2026-12-04T10:00:00.000Z',
})
const named = (words: string, members: TeamMember[], me?: TeamMember) =>
  membersNamed(words, members, me?.id).map((m) => [m.title, m.detail])

describe('the members “@” offers', () => {
  const emma = member(1, 'Emma Stone')
  const sam = member(2, 'Sam Ma')
  const maya = member(3, 'Maya Lindqvist')
  const qing = member(4, '苏晴')

  it('are those with the letters in their name, in any case, the best match first', () => {
    const all = [emma, sam, maya, qing]
    expect(named('ma', all).map(([name]) => name)).toEqual([
      'Maya Lindqvist',
      'Sam Ma',
      'Emma Stone',
    ])
    expect(named('LIND', all).map(([name]) => name)).toEqual(['Maya Lindqvist'])
    expect(named('晴', all).map(([name]) => name)).toEqual(['苏晴'])
    expect(named('zz', all)).toEqual([])
  })

  it('say who is the reader, and where each of two of one name is', () => {
    const here = member(5, 'Alex Kim', 'America/New_York')
    const there = member(6, 'Alex Kim', 'Asia/Seoul')
    expect(named('a', [here, there, maya], maya)).toEqual([
      ['Alex Kim', 'New York'],
      ['Alex Kim', 'Seoul'],
      ['Maya Lindqvist', 'You'],
    ])
    expect(named('alex', [here])).toEqual([['Alex Kim', undefined]])
  })
})
