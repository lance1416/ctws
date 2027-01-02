import { DomainError } from '../../platform/errors'

/** Only a member of the team can be named on its things; a private workspace has no others. */
export class NotInThisTeamError extends DomainError {
  constructor() {
    super('unprocessable', {
      type: 'urn:ctws:problem:person-not-in-team',
      title: 'That person is not in this team.',
    })
  }
}
