import { DomainError } from '../../platform/errors'

/** A repeat rule the expander cannot use. */
export class BadRuleError extends DomainError {
  constructor(why = 'That repeat rule schedules nothing') {
    super('unprocessable', { detail: why })
  }
}

/** A meeting that happens once has no occurrences after its one to change. */
export class OnceOnlyError extends DomainError {
  constructor() {
    super('unprocessable', {
      detail: 'This meeting happens once, so there is nothing after it to change',
    })
  }
}

/** People of the address book for a team's meeting; a team has none. */
export class MembersOnlyError extends DomainError {
  constructor() {
    super('unprocessable', { detail: 'A team’s meeting has members of the team, not people' })
  }
}

/** Members for a meeting of a private workspace, which has none. */
export class PeopleOnlyError extends DomainError {
  constructor() {
    super('unprocessable', { detail: 'Only a team’s meeting has members' })
  }
}

/** Meetings that took place would be cancelled, and nobody said they know. */
export class AlreadyHeldError extends DomainError {
  constructor(held: number) {
    super('conflict', {
      detail:
        held === 0
          ? 'None of these meetings has taken place yet. Nothing was cancelled.'
          : `${held} of these meetings already took place. Nothing was cancelled.`,
    })
  }
}

/** A change from one occurrence on that something else was built on. */
export class ChangedSinceError extends DomainError {
  constructor() {
    super('conflict', { detail: 'The meeting was changed since, so this cannot be undone' })
  }
}

/**
 * One occurrence cancelled from its More menu: not there, but not gone either, since it
 * can be taken back. Named, so its page can say so rather than call it deleted.
 */
export class OccurrenceCancelledError extends DomainError {
  constructor() {
    super('not-found', {
      type: 'urn:ctws:problem:occurrence-cancelled',
      title: 'Occurrence cancelled',
    })
  }
}
