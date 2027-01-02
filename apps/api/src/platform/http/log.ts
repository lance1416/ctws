import type { FastifyRequest } from 'fastify'

/**
 * What a failure was, with nothing a person typed. An error's message may quote the values of a
 * request (a query with its parameters, a value the database could not read), so none is written:
 * its name, the database's codes, and where in the code it was thrown.
 */
function causeOf(error: unknown, depth = 0): Record<string, unknown> | undefined {
  if (typeof error !== 'object' || error === null || depth > 3) return undefined
  const { name, code, constraint, table, column, routine, stack, message, cause, errors } =
    error as Partial<Record<string, unknown>>
  // The stack opens with the message, lines of it and all: only what follows is frames.
  const trace = typeof stack === 'string' ? stack : ''
  const text = typeof message === 'string' ? message : ''
  const past = text ? trace.indexOf(text) + text.length : 0
  const frames = trace
    .slice(past)
    .split('\n')
    .flatMap((line) => (/^\s+at /.test(line) ? [line.trim().slice(3)] : []))
  return {
    name,
    ...(code !== undefined && { code }),
    ...(constraint !== undefined && { constraint }),
    ...(table !== undefined && { table }),
    ...(column !== undefined && { column }),
    ...(routine !== undefined && { routine }),
    ...(Array.isArray(cause) && { issues: cause.map(issueOf) }),
    ...(Array.isArray(errors) && { errors: causesOf(errors, depth + 1) }),
    ...(frames.length > 0 && { at: shortened(frames) }),
    ...(!Array.isArray(cause) && cause !== undefined && { cause: causeOf(cause, depth + 1) }),
  }
}

/** Of the way to a failure, the place in this code: a query of anybody's fails in the library. */
const placeOf = (at: string[]) => at.find((frame) => !/node_modules|node:/.test(frame)) ?? at[0]

/** The first frames, and the place where it comes after them. */
function shortened(frames: string[]): string[] {
  const at = frames.slice(0, 8)
  const place = placeOf(frames)
  return place === undefined || at.includes(place) ? at : [...at, place]
}

/** A cause by its place alone, as the rest of its way through the code can differ each time. */
const kindOf = (said: unknown) =>
  JSON.stringify(said, (key, value: unknown) => (key === 'at' ? placeOf(value as string[]) : value))

/** Several failures at once, as a clean-up tells them: each cause once, and a few at most. */
function causesOf(errors: unknown[], depth: number) {
  const causes = errors.map((error) => causeOf(error, depth))
  return [...new Map(causes.map((cause) => [kindOf(cause), cause])).values()].slice(0, 5)
}

/** Where an answer did not fit its contract, and how: never the value that did not. */
function issueOf(issue: unknown): { path: unknown; code: unknown } {
  const { instancePath, keyword, path, code } = issue as Partial<Record<string, unknown>>
  return { path: instancePath ?? path, code: keyword ?? code }
}

/** One line for a request the server failed: what was asked for by its route, never its address. */
export function logFailure(req: FastifyRequest, status: number, error: unknown): void {
  console.error(
    JSON.stringify({
      time: req.server.clock().toISOString(),
      level: 'error',
      requestId: req.id,
      method: req.method,
      route: req.routeOptions.url ?? null,
      status,
      cause: causeOf(error),
    }),
  )
}

const HOUR = 60 * 60_000

/**
 * One line for work of the server's own that failed. It is tried again each minute, so the same
 * failure of the same work is said once an hour.
 */
export function workLog(clock: () => Date): (work: string, error: unknown) => void {
  const saidAt = new Map<string, number>()
  return (work, error) => {
    const cause = causeOf(error)
    const now = clock()
    const same = kindOf([work, cause])
    if (now.getTime() - (saidAt.get(same) ?? -Infinity) < HOUR) return
    saidAt.set(same, now.getTime())
    console.error(JSON.stringify({ time: now.toISOString(), level: 'error', work, cause }))
  }
}
