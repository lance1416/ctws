import { idFrom, personId } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { toFields, type Draft } from './draft'

const lena = idFrom(personId, '0190a000-0000-7000-8000-000000000001')

const opened: Draft = {
  direction: 'received',
  channel: 'email',
  parties: [{ type: 'person', id: lena, name: 'Lena Fischer', role: null, address: null }],
  typed: {},
  meAs: 'to',
  subject: 'Onsite dates',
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
const waiting: Draft = { ...opened, direction: 'sent', turn: 'them', followUpOn: '2026-10-12' }

describe('a draft as the server takes it', () => {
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
