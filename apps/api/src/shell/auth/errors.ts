import { TEAM_REFUSALS } from '@ctws/contracts'
import { DomainError } from '../../platform/errors'

export class EmailTakenError extends DomainError {
  constructor() {
    super('conflict', {
      type: 'urn:ctws:problem:email-taken',
      title: 'That email is already registered',
    })
  }
}

export class RegistrationClosedError extends DomainError {
  constructor() {
    super('forbidden', {
      type: 'urn:ctws:problem:registration-closed',
      title: 'Registration is closed',
    })
  }
}

export class InvalidCredentialsError extends DomainError {
  constructor() {
    super('unauthenticated', {
      type: 'urn:ctws:problem:invalid-credentials',
      title: 'Invalid email or password',
    })
  }
}

/** Changing the password needs the current one, and it was not that. */
export class WrongPasswordError extends DomainError {
  constructor() {
    super('forbidden', {
      type: 'urn:ctws:problem:wrong-password',
      title: 'That is not your current password',
    })
  }
}

export class SessionRequiredError extends DomainError {
  constructor() {
    super('unauthenticated', {
      type: 'urn:ctws:problem:session-required',
      title: 'Authentication required',
    })
  }
}

/** One answer for a link that was used, is over or never was, so that nothing is told of it. */
export class LinkOverError extends DomainError {
  constructor() {
    super('not-found', {
      type: 'urn:ctws:problem:link-over',
      title: 'This link does not work any more',
    })
  }
}

/** The page writes for one account, and its browser has since signed in as another. */
export class OtherAccountError extends DomainError {
  constructor() {
    super('conflict', {
      type: 'urn:ctws:problem:other-account',
      title: 'Not saved: another account is signed in now.',
    })
  }
}

/** One answer for a team the person is not in and for none at all, so ids cannot be probed. */
export class NotAMemberError extends DomainError {
  constructor() {
    super('forbidden', {
      type: TEAM_REFUSALS.notAMember,
      title: 'You are not in this team.',
    })
  }
}

/** The handle is another account's; handles are one per instance, whatever the case. */
export class UsernameTakenError extends DomainError {
  constructor() {
    super('conflict', {
      type: 'urn:ctws:problem:username-taken',
      title: 'That username is taken.',
    })
  }
}

/** All three parts of the account's name emptied at once. */
export class NameRequiredError extends DomainError {
  constructor() {
    super('unprocessable', {
      type: 'urn:ctws:problem:name-required',
      title: 'A name needs at least one part.',
    })
  }
}

/** Who makes or joins a team has no name for the other members to see, and gave none. */
export class YourNameFirstError extends DomainError {
  constructor() {
    super('unprocessable', {
      type: TEAM_REFUSALS.yourNameFirst,
      title: 'Add your name first. The other members see it.',
    })
  }
}
