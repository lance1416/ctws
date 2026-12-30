import type { Connection, ConnectionReason } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { isPast, peopleLine, whyLines } from './why'

const MONZO = { type: 'organisation', title: 'Monzo' } as const
const job = (over: object) =>
  ({
    how: 'field',
    field: 'works-at',
    ownField: false,
    jobTitle: null,
    from: null,
    to: null,
    past: false,
    partyRole: null,
    ...over,
  }) as ConnectionReason
const linked = (note: string | null) =>
  ({ how: 'linked', relationId: 'r', note }) as unknown as ConnectionReason
const via = (type: string, title: string, over: object = {}) =>
  ({
    how: 'through',
    via: { type, id: title, title },
    partyRole: null,
    past: false,
    ...over,
  }) as ConnectionReason
const lines = (
  type: 'person' | 'project' | 'meeting' | 'communication',
  ...reasons: ConnectionReason[]
) => whyLines({ type, title: 'The row', reasons }, MONZO)

describe('why a thing is connected', () => {
  it('is the job, now or before', () => {
    expect(lines('person', job({ jobTitle: 'Recruiter' }))).toEqual(['Recruiter'])
    expect(lines('person', job({}))).toEqual(['Works there'])
    expect(lines('person', job({ jobTitle: 'Recruiter', past: true, to: '2026-03' }))).toEqual([
      'Recruiter until March 2026',
    ])
    expect(lines('person', job({ past: true }))).toEqual(['Worked there before'])
  })

  it('is every reason, the words written on it among them', () => {
    expect(lines('person', job({ jobTitle: 'Recruiter' }), linked('Found me on a forum'))).toEqual([
      'Recruiter',
      'Found me on a forum',
    ])
  })

  it('is not said of one connected by hand without words, or in the project', () => {
    expect(lines('project', linked(null))).toEqual([])
    expect(lines('project', linked(null), via('task', 'Apply'))).toEqual(['Has the task “Apply”'])
    expect(lines('project', via('task', 'Apply'), via('task', 'Call')).join()).toBe(
      'Has 2 tasks connected here',
    )
  })

  it('names the people between, by where they stood', () => {
    expect(lines('meeting', via('person', 'Priya Nair'), via('person', '欧阳明月'))).toEqual([
      'With Priya Nair, 欧阳明月',
    ])
    expect(
      lines(
        'communication',
        via('person', 'Priya Nair', { partyRole: 'cc' }),
        via('person', 'Chloe Byrne', { partyRole: 'from', past: true }),
      ),
    ).toEqual(['From Chloe Byrne, who worked there then, Cc Priya Nair'])
  })
})

describe('who a meeting or a message was with', () => {
  const names = (...all: string[]) => all.map((name) => ({ id: null, name }))
  const message = (over: object) =>
    ({
      type: 'communication',
      channel: 'email',
      direction: 'received',
      parties: names('Chloe Byrne'),
      reasons: [linked(null)],
      ...over,
    }) as unknown as Connection

  it('is From, To or With, two names and how many more', () => {
    expect(peopleLine(message({ parties: [{ id: null, name: 'Chloe Byrne', from: true }] }))).toBe(
      'From Chloe Byrne',
    )
    // A received email that names nobody in From has those it was to, and nobody is made of them.
    expect(peopleLine(message({}))).toBe('With Chloe Byrne')
    expect(peopleLine(message({ channel: 'message' }))).toBe('From Chloe Byrne')
    expect(peopleLine(message({ direction: 'sent', parties: names('A', 'B', 'C') }))).toBe(
      'To A, B and 1 other',
    )
    expect(peopleLine(message({ channel: 'call', parties: names('A', 'B', 'C', 'D') }))).toBe(
      'With A, B and 2 others',
    )
    expect(
      peopleLine({
        type: 'meeting',
        attendees: names('Mira Chen'),
        reasons: [linked(null)],
      } as unknown as Connection),
    ).toBe('With Mira Chen')
  })

  it('is not said twice, nor of nobody', () => {
    expect(peopleLine(message({ reasons: [via('person', 'Chloe Byrne')] }))).toBeNull()
    expect(peopleLine(message({ parties: [] }))).toBeNull()
  })
})

describe('whether it is over', () => {
  it('is, once every job there has ended', () => {
    expect(isPast({ reasons: [job({ past: true })] })).toBe(true)
    expect(isPast({ reasons: [job({ past: true }), job({})] })).toBe(false)
  })

  it('is not, for what is there another way', () => {
    expect(isPast({ reasons: [linked(null)] })).toBe(false)
    expect(isPast({ reasons: [via('person', 'Ada', { past: true })] })).toBe(false)
  })
})
