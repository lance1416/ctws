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
  it('names all that goes, with the roles, and that it cannot be undone', () => {
    expect(deleteQuestion({ name: 'Harbour', roleCount: 3 }, goes)).toBe(
      'Delete Harbour? Its details and profile notes go. Its 2 web links, 1 reminder, 1 connection you added (1 with a reason) and places in 4 messages go. 3 people lose a job there. The people, notes, projects, tasks, meetings and messages themselves stay. This cannot be undone.',
    )
  })
})
