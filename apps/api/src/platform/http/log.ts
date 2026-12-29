import type { FastifyRequest } from 'fastify'

/**
 * What a failure was, with nothing a person typed. An error's message may quote the values of a
 * request (a query with its parameters, a value the database could not read), so none is written:
 * its name, the database's codes, and where in the code it was thrown.
 */
function causeOf(error: unknown, depth = 0): Record<string, unknown> | undefined {
  if (typeof error !== 'object' || error === null || depth > 3) return undefined
  const { name, code, constraint, table, column, routine, stack, message, cause } =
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
    ...(frames.length > 0 && { at: frames.slice(0, 8) }),
    ...(!Array.isArray(cause) && cause !== undefined && { cause: causeOf(cause, depth + 1) }),
  }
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
