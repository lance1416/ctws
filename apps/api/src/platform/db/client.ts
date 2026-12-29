import { sql } from 'drizzle-orm'
import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres'
import { type CustomTypesConfig, Pool, type PoolClient, type PoolConfig, types } from 'pg'
import { markAway } from './away'

export type Db = NodePgDatabase & { $client: Pool }

/**
 * A `date` is a calendar day, not an instant, so it stays the `YYYY-MM-DD` Postgres sends. Read as
 * a Date it would be midnight in the server's zone, a day early once written out in UTC west of
 * Greenwich. Set here once, so no query has to cast a day to text.
 */
const typeParsers: CustomTypesConfig = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary') =>
    oid === types.builtins.DATE
      ? (value: string) => value
      : types.getTypeParser(oid, format)) as CustomTypesConfig['getTypeParser'],
}

export type Limits = Pick<
  PoolConfig,
  'connectionTimeoutMillis' | 'statement_timeout' | 'query_timeout'
>

/**
 * How long a request may wait: for a connection, for the database to give up on a statement, and,
 * past that, for a database that has stopped answering altogether. A migration takes none.
 */
export const REQUEST_LIMITS: Limits = {
  connectionTimeoutMillis: 10_000,
  statement_timeout: 15_000,
  query_timeout: 20_000,
}

export function createDb(connectionString: string, limits: Limits = {}): Db {
  const pool = new Pool({ connectionString, types: typeParsers, ...limits })
  // The server ends its connections when it restarts. An error with no listener ends this
  // process; the pool drops the connection and makes the next one anew.
  pool.on('error', lost)
  pool.on('connect', (client) => {
    client.on('error', lost)
    watch(client)
  })
  markAway(pool)
  return drizzle(pool)
}

const lost = (error: Error & { code?: string }) =>
  console.error(`database connection lost: ${error.code ?? error.message}`)

/**
 * A connection takes one statement at a time. Several asked for at once inside a transaction are
 * sent in turn here: the driver's own queue counts the wait against each one's time limit, and
 * its next major version drops it.
 *
 * And two things neither the driver nor drizzle does. A statement past `query_timeout` is still on
 * its connection, and every later one would wait behind it: the connection is closed. And a
 * transaction whose `begin` fails is never given back by drizzle, so it is given back here.
 */
function watch(client: PoolClient): void {
  const query = client.query.bind(client) as (...args: unknown[]) => unknown
  const failed = (sent: unknown, error: Error) => {
    if (error.message === 'Query read timeout') void client.end()
    const text = typeof sent === 'string' ? sent : (sent as { text?: string }).text
    if (text?.startsWith('begin')) client.release(error)
  }
  let before: Promise<unknown> = Promise.resolve()
  client.query = ((...args: unknown[]) => {
    const done = args.at(-1)
    if (typeof done === 'function') {
      // The pool's own `query` gives the connection back itself.
      args[args.length - 1] = (error: Error | null, result: unknown) => {
        if (error?.message === 'Query read timeout') void client.end()
        ;(done as (e: Error | null, r: unknown) => void)(error, result)
      }
      return query(...args)
    }
    const run = before.then(() => query(...args))
    before = run.catch(() => undefined)
    return run.catch((error: Error) => {
      failed(args[0], error)
      throw error
    })
  }) as PoolClient['query']
}

/**
 * Whether the database answers within `ms`, for the health check. Asked once at a time, so one
 * that hangs does not gather a connection for every check.
 */
export function databaseProbe(db: Db, ms = 2000): () => Promise<'ok' | 'down'> {
  let asked: Promise<boolean> | null = null
  return async () => {
    asked ??= db
      .execute(sql`select 1`)
      .then(
        () => true,
        () => false,
      )
      .finally(() => (asked = null))
    let timer: NodeJS.Timeout | undefined
    const late = new Promise<boolean>((done) => (timer = setTimeout(done, ms, false)))
    try {
      return (await Promise.race([asked, late])) ? 'ok' : 'down'
    } finally {
      clearTimeout(timer)
    }
  }
}

export async function closeDb(db: Db): Promise<void> {
  await db.$client.end()
}

/**
 * An open transaction. A lock, or a write that must land with others, takes this rather than
 * `Queryable`: on the pool a lock is released as soon as its statement ends.
 */
export type Tx = Parameters<Parameters<Db['transaction']>[0]>[0]

/** A service works the same on the pool and inside a caller's transaction. */
export type Queryable = Db | Tx
