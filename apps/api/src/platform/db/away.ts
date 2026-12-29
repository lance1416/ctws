import type { Pool } from 'pg'
import { causeChain } from './sql'

/**
 * Failures to get a connection, marked as they happen: the network codes among them (a refused
 * or unknown host) are not the database's alone.
 */
const unreached = new WeakSet<object>()

const note = <E>(error: E): E => {
  if (typeof error === 'object' && error !== null) unreached.add(error)
  return error
}

export function markAway(pool: Pool): void {
  const connect = pool.connect.bind(pool) as (cb?: unknown) => unknown
  pool.connect = ((done?: (error: Error | undefined, ...rest: unknown[]) => void) =>
    done
      ? connect((error: Error | undefined, ...rest: unknown[]) => done(note(error), ...rest))
      : (connect() as Promise<unknown>).catch((error: unknown) => {
          throw note(error)
        })) as Pool['connect']
}

/** SQLSTATEs of a server going away, full, or giving up on a statement. */
const AWAY_CODE = /^(08\w{3}|57014|57P0\d|53300)$/
/** What the driver says of a connection it has lost or given up on. */
const AWAY_SAID = /Query read timeout|Connection terminated|not queryable/

/** The database could not be asked, or did not answer: nothing about the request is wrong. */
export const isDatabaseAway = (error: unknown): boolean =>
  causeChain(error).some(
    (e) =>
      unreached.has(e) ||
      (typeof e.code === 'string' && AWAY_CODE.test(e.code)) ||
      (e instanceof Error && AWAY_SAID.test(e.message)),
  )
