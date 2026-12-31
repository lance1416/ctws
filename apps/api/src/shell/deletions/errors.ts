import { DELETION_REFUSALS } from '@ctws/contracts'
import { DomainError, type Shown } from '../../platform/errors'

const refusal = (why: keyof typeof DELETION_REFUSALS, title: string): Shown => ({
  type: DELETION_REFUSALS[why],
  title,
})

export class RestoreExpiredError extends DomainError {
  constructor() {
    super('conflict', refusal('expired', 'Its 30 days are over.'))
  }
}

export class DeletedAgainError extends DomainError {
  constructor() {
    super('conflict', refusal('deletedAgain', 'It was deleted again.'))
  }
}

/** The copy has something the database has no place for, and no step says what became of it. */
export class TooOldError extends DomainError {
  constructor() {
    super('conflict', refusal('tooOld', 'It was deleted in an older version.'))
  }
}

export class IsBackError extends DomainError {
  constructor() {
    super('conflict', refusal('isBack', 'It was restored in the meantime.'))
  }
}

export class MoreThanAskedError extends DomainError {
  constructor() {
    super('conflict', refusal('moreThanAsked', 'More was deleted in the meantime.'))
  }
}

/** What it belongs to is deleted too, and `sentence` says what comes first. */
export class OwnerDeletedError extends DomainError {
  constructor(sentence: string) {
    super('conflict', refusal('ownerDeleted', sentence))
  }
}

export class OwnerGoneError extends DomainError {
  constructor(sentence: string) {
    super('conflict', refusal('ownerGone', sentence))
  }
}

export class SeriesChangedError extends DomainError {
  constructor() {
    super('conflict', refusal('seriesChanged', 'The series was changed since.'))
  }
}
