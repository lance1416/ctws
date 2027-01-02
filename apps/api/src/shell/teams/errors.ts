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

/** The setting for teams is off. */
export class TeamsOffError extends DomainError {
  constructor() {
    super('forbidden', {
      type: TEAM_REFUSALS.teamsOff,
      title: 'Teams are turned off on this server.',
    })
  }
}
