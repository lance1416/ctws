import type { UserId } from '@ctws/contracts'
import type { Tx } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'
import { ChangedSinceError, DomainError } from '../../platform/errors'
import { nameOfOther } from '../../shell/members'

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

/** A change to a series that something else was built on, by who asks or by nobody known. */
class MeetingChangedError extends DomainError {
  constructor() {
    super('conflict', { detail: 'The meeting was changed since, so this cannot be undone' })
  }
}

/** Why a change to a series cannot be undone; `by` is who changed the series since. */
export async function changedSince(tx: Tx, ctx: Actor, by: UserId | null): Promise<DomainError> {
  const name = await nameOfOther(tx, ctx, by)
  return name === null ? new MeetingChangedError() : new ChangedSinceError(name)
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
