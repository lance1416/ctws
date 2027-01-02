import { ACCESS_REQUIRED, CHANGED_SINCE } from '@ctws/contracts'

/**
 * What a refusal is, which decides its status: 400 a request in the wrong form, 422 one in the
 * right form that cannot hold, 409 one the current state refuses, 503 one this server is not set
 * up to do.
 */
export type ErrorKind =
  | 'unauthenticated'
  | 'forbidden'
  | 'not-found'
  | 'conflict'
  | 'invalid'
  | 'unprocessable'
  | 'unavailable'

/**
 * Everything of a refusal the client sees; nothing else of the error is sent. Most refusals are
 * the plain problem for their status and say what went wrong in `detail`. One the client tells
 * apart by name has its own `type`, and with it its own `title`, and may have members of its own
 * beside them (RFC 9457 extension members) for what the client needs to go on.
 */
export type Shown =
  | { detail: string }
  | { type: `urn:ctws:problem:${string}`; title: string; members?: Record<string, unknown> }

/** A refusal named by the domain; the HTTP layer decides how it is sent. */
export class DomainError extends Error {
  constructor(
    readonly kind: ErrorKind,
    readonly shown: Shown,
  ) {
    super('detail' in shown ? shown.detail : shown.title)
    this.name = new.target.name
  }
}

/**
 * Missing, deleted or in another workspace: the three read the same, so ids cannot be probed.
 * `entity` is what the client asked for, such as "Task".
 */
export class NotFound extends DomainError {
  constructor(readonly entity: string) {
    super('not-found', { detail: `${entity} not found` })
  }
}

/**
 * What an Undo would take back was changed after it, and nothing was written. `by` is the name of who
 * did that; null when it was the person himself, or nobody is known.
 */
export class ChangedSinceError extends DomainError {
  constructor(by: string | null) {
    super('conflict', {
      type: CHANGED_SINCE,
      title: `${by === null ? 'This was changed' : `${by} changed this`} after you. Nothing was undone.`,
      members: { by },
    })
  }
}

/** Cloudflare Access is in front, and the request did not prove that it came through it. */
export class AccessRequiredError extends DomainError {
  constructor() {
    super('forbidden', { type: ACCESS_REQUIRED, title: 'Sign in to Cloudflare Access first' })
  }
}
