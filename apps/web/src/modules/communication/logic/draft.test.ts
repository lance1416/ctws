import { idFrom, personId } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { changedFields, changesRoles, toFields, type Draft } from './draft'

const lena = idFrom(personId, '0190a000-0000-7000-8000-000000000001')

const opened: Draft = {
  direction: 'received',
  channel: 'email',
  parties: [{ type: 'person', id: lena, name: 'Lena Fischer', role: null, address: null }],
  typed: {},
  meAs: 'to',
  subject: 'Onsite dats',
  when: '2026-10-07T10:00',
  body: ' As it was logged. ',
  attachments: [],
  link: null,
  projectId: null,
  turn: null,
  followUpOn: null,
  thread: null,
  notNow: null,
}
const at = (when: string) => `${when}:00.000Z`
const waiting: Draft = { ...opened, direction: 'sent', turn: 'them', followUpOn: '2026-10-12' }

describe('what an edit sends', () => {
  it('is nothing when nothing changed', () => {
    expect(changedFields(opened, opened, at)).toEqual({})
    expect(changedFields({ ...opened, subject: 'Onsite dats ' }, opened, at)).toEqual({})
  })

  it('is only what changed: not the time, not who it was with', () => {
    expect(changedFields({ ...opened, subject: 'Onsite dates' }, opened, at)).toEqual({
      subject: 'Onsite dates',
    })
    expect(changedFields({ ...opened, body: '' }, opened, at)).toEqual({ body: null })
  })

  it('has the time when the minute changed', () => {
    expect(changedFields({ ...opened, when: '2026-10-07T10:01' }, opened, at)).toEqual({
      occurredAt: '2026-10-07T10:01:00.000Z',
    })
  })

  it('moves the follow-up day alone, and ends the wait without one', () => {
    expect(changedFields({ ...waiting, followUpOn: '2026-10-14' }, waiting, at)).toEqual({
      followUpOn: '2026-10-14',
    })
    expect(changedFields({ ...waiting, turn: null }, waiting, at)).toEqual({ turn: null })
  })

  it('says an answer is mine to give, or that none is due', () => {
    const mine: Draft = { ...opened, turn: 'me', followUpOn: '2026-10-09' }
    expect(changedFields(mine, opened, at)).toEqual({ turn: 'me', followUpOn: '2026-10-09' })
    expect(changedFields({ ...mine, turn: 'nobody' }, mine, at)).toEqual({ turn: 'nobody' })
  })

  it('drops a turn that its direction cannot have; a call can have either', () => {
    expect(toFields({ ...waiting, direction: 'received' })).toMatchObject({
      turn: null,
      followUpOn: null,
    })
    expect(toFields({ ...waiting, direction: 'received', channel: 'call' })).toMatchObject({
      turn: 'them',
      followUpOn: '2026-10-12',
    })
  })
})

describe('the roles', () => {
  it('matter only to an edit that touches them', () => {
    expect(changesRoles({ ...opened, subject: 'Onsite dates' }, opened)).toBe(false)
    expect(changesRoles({ ...opened, parties: [] }, opened)).toBe(true)
    expect(changesRoles({ ...opened, meAs: 'cc' }, opened)).toBe(true)
  })
})
