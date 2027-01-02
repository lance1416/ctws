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

/** The name to delete a team by is another: it may be another team that the person means. */
export class OtherNameError extends DomainError {
  constructor() {
    super('unprocessable', {
      type: TEAM_REFUSALS.otherName,
      title: 'That isn’t the name of this team.',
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
