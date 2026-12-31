import { describe, expect, it } from 'vitest'
import { deleteQuestion } from './OrganisationMore'

const goes = {
  savedLinks: 2,
  reminders: 1,
  connections: 1,
  connectionsWithWhy: 1,
  meetings: 0,
  messages: 4,
}

describe('the question before an organisation is deleted', () => {
  it('names all that goes, with the roles, where its name stays, and that it can come back', () => {
    expect(deleteQuestion({ name: 'Harbour', roleCount: 3 }, goes)).toBe(
      'Delete Harbour? Its details and profile notes go. Its 2 web links, 1 reminder and 1 connection you added (1 with a reason) go. 3 people lose a job there. Its name stays on 4 messages. The people, notes, projects, tasks, meetings and messages themselves stay. You can get it back for 30 days.',
    )
  })
})
