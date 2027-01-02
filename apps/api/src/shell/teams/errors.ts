import { TEAM_REFUSALS } from '@ctws/contracts'
import { DomainError } from '../../platform/errors'

/** A team has one owner, always. */
export class OwnerStaysError extends DomainError {
  constructor() {
    super('conflict', {
      type: TEAM_REFUSALS.ownerStays,
      title: 'The owner of a team can’t leave it or be removed.',
    })
  }
}

/** The server is set up without teams. */
export class TeamsOffError extends DomainError {
  constructor() {
    super('forbidden', {
      type: 'urn:ctws:problem:teams-off',
      title: 'This server has no teams.',
    })
  }
}
