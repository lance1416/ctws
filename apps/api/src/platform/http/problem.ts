import { STATUS_CODES } from 'node:http'
import type { FastifyReply } from 'fastify'
import type { Problem } from '@ctws/contracts'

/**
 * The plain problem for `status` (RFC 9457 `about:blank`): its title is the status's own phrase,
 * and what went wrong goes in `detail`.
 */
export function plainProblem(status: number, detail?: string): Problem {
  return {
    type: 'about:blank',
    title: STATUS_CODES[status] ?? 'Error',
    status,
    ...(detail ? { detail } : {}),
  }
}

/**
 * Answers with the problem: for what has the last word on a request, such as the error handler. A
 * hook must throw `RefusedError` instead. After a hook that sends by itself the route can still run,
 * while the answer is on its way or once the client has gone away.
 */
export function sendProblem(reply: FastifyReply, problem: Problem): void {
  reply.status(problem.status).type('application/problem+json').send(problem)
}

/** Thrown by a hook to end the request with `problem`. It is expected, so nothing is logged of it. */
export class RefusedError extends Error {
  override name = 'RefusedError'
  constructor(readonly problem: Problem) {
    super(problem.title)
  }
}
