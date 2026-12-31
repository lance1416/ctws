import { Client } from 'pg'
import { takeAlone } from '../../platform/db/inUse'
import { LOCKS } from '../../platform/db/locks'
import { DumpError } from './errors'
import { described, type Facts, factsOf } from './facts'

/**
 * Checks that a restore may have this database, and keeps servers off it until `release`. One with
 * no tables will do, or a CTWS with no accounts; a CTWS that has them only when `replace` is the
 * e-mail of its first admin, so that nobody replaces an instance they took for another. Never
 * another app's. `replacesAt` is the database's time, and null when no account goes.
 */
export async function claim(
  databaseUrl: string,
  opts: {
    replace: string | null
    known: ReadonlySet<number>
    say: (line: string) => void
    /** What the dump holds, said beside what it would replace. */
    dumped: Facts
  },
): Promise<{ replacesAt: Date | null; release: () => Promise<void> }> {
  const client = new Client({ connectionString: databaseUrl })
  // Its queries say so when it is lost.
  client.on('error', () => undefined)
  await client.connect()
  try {
    const { rows } = await client.query<{ now: Date; others: number; restoring: boolean }>(
      `select now() as now, (select count(*)::int from pg_stat_activity
          where datname = current_database() and pid <> pg_backend_pid()
            and backend_type = 'client backend') as others,
        exists (select 1 from pg_locks
          where locktype = 'advisory' and classid = 0 and objid = $1 and objsubid = 1
            and database = (select oid from pg_database where datname = current_database())
            and mode = 'ExclusiveLock' and granted) as restoring`,
      [LOCKS.inUse],
    )
    if (rows[0]!.restoring) {
      throw new DumpError('Another restore is running on this database. Wait until it is done.')
    }
    // In a transaction, so that the lock ends with it even through a pooler.
    await client.query('begin')
    // Connections as well as the lock: a version before this one takes no lock.
    if (rows[0]!.others > 0 || !(await takeAlone(client))) {
      throw new DumpError('The database is in use. Stop the api first, then restore.')
    }
    // Reading a table locks it until the transaction ends, or goes back to before: psql drops them.
    await client.query('savepoint before_reading')
    const held = await contentsOf(client, opts.known)
    await client.query('rollback to savepoint before_reading')
    if (held === 'other') {
      throw new DumpError(
        'This database holds something that is not CTWS. Restore into an empty one.',
      )
    }
    const admin = held === 'empty' ? null : held.admin
    if (held !== 'empty' && admin !== null) {
      const { host, pathname } = new URL(databaseUrl)
      const both =
        `  here:     ${described(held)} (database ${decodeURIComponent(pathname.slice(1))} on ${host})\n` +
        `  the dump: ${described(opts.dumped)}`
      if (opts.replace?.trim().toLowerCase() !== admin.toLowerCase()) {
        const why =
          opts.replace === null
            ? 'This instance already has accounts.'
            : `--replace says ${opts.replace}, and this instance is ${admin}’s.`
        throw new DumpError(
          `${why}\n${both}\nRestoring deletes everything that is here. If that is what you want, ` +
            `add: --replace ${admin}`,
        )
      }
      opts.say(`Replacing what is here with the dump.\n${both}`)
    }
    return { replacesAt: admin === null ? null : rows[0]!.now, release: () => client.end() }
  } catch (error) {
    await client.end()
    throw error
  }
}

/** What is in the database: nothing, a CTWS, or anything else. */
async function contentsOf(
  client: Client,
  known: ReadonlySet<number>,
): Promise<'empty' | 'other' | Facts> {
  const { rows } = await client.query<{ tables: number; elsewhere: number; ours: boolean }>(`
    select count(*)::int as tables,
      count(*) filter (where n.nspname not in ('public', 'drizzle'))::int as elsewhere,
      to_regclass('drizzle.__drizzle_migrations') is not null
        and to_regclass('public.users') is not null
        and to_regclass('public.workspaces') is not null as ours
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind in ('r', 'p', 'v', 'm', 'f')
      and n.nspname <> 'information_schema' and n.nspname !~ '^pg_'`)
  const { tables, elsewhere, ours } = rows[0]!
  if (tables === 0) return 'empty'
  if (!ours || elsewhere > 0) return 'other'
  // Another app may keep its migrations the same way; only a CTWS began with this one's first.
  const first = await client.query<{ at: string }>(
    'select min(created_at) as at from drizzle.__drizzle_migrations',
  )
  if (Number(first.rows[0]!.at) !== Math.min(...known)) return 'other'
  return factsOf(client)
}
