import type { PersonResponse } from '@ctws/contracts'
import { describe, expect, it } from 'vitest'
import { deleteQuestion } from './deleteQuestion'

const nothing = {
  savedLinks: 0,
  reminders: 0,
  connections: 0,
  connectionsWithWhy: 0,
  meetings: 0,
  messages: 0,
}
const priya = (roles: number) => ({
  name: 'Priya Shah',
  roles: Array.from({ length: roles }) as PersonResponse['roles'],
})

describe('the question before a person is deleted', () => {
  it('names all that goes, with their roles and places', () => {
    expect(deleteQuestion(priya(1), { ...nothing, savedLinks: 1, meetings: 2, messages: 1 })).toBe(
      'Delete Priya Shah? Their contact details, birthday and profile notes go. Their 1 web link and 1 job go. Their name stays on 1 message. In 2 meetings, their name stays on the dates already held and goes from those to come. Notes about them, messages with them, and the meetings and tasks connected to them stay. You can get them back for 30 days.',
    )
  })

  it('adds no sentence where nothing else goes', () => {
    expect(deleteQuestion(priya(0), nothing)).toBe(
      'Delete Priya Shah? Their contact details, birthday and profile notes go. Notes about them, messages with them, and the meetings and tasks connected to them stay. You can get them back for 30 days.',
    )
  })
})
