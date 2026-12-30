import { DomainError } from '../../platform/errors'

/** A merge whose two sides are the same organisation. */
export class MergeIntoItself extends DomainError {
  constructor() {
    super('invalid', { detail: 'an organisation cannot be merged into itself' })
  }
}

/** Two notes that together are longer than one may be. */
export class NotesTooLong extends DomainError {
  constructor(max: number) {
    super('unprocessable', {
      detail: `Their notes together are longer than one note can be (${max.toLocaleString('en')} characters). Shorten one and merge again.`,
    })
  }
}
