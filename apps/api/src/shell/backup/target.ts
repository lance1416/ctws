import { Client } from 'pg'
import { takeAlone } from '../../platform/db/inUse'
import { DumpError } from './errors'

const accountsOf = (n: number) => `${n} ${n === 1 ? 'account' : 'accounts'}`

/**
 * Checks that a restore may have this database, and keeps servers off it until `release`. One with
 * no tables will do, or a CTWS with no accounts; with `replace` a CTWS that has them, after saying
 * what goes. Never another app's.
 */
export async function claim(
  databaseUrl: string,
  opts: { replace: boolean; known: ReadonlySet<number>; say: (line: string) => void },
): Promise<{ release: () => Promise<void> }> {
  const client = new Client({ connectionString: databaseUrl })
  // Its queries say so when it is lost.
  client.on('error', () => undefined)
  await client.connect()
  try {
    const { rows } = await client.query<{ others: number }>(`
      select count(*)::int as others from pg_stat_activity
      where datname = current_database() and pid <> pg_backend_pid()
        and backend_type = 'client backend'`)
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
    if (held !== 'empty' && held.accounts > 0) {
      const { host, pathname } = new URL(databaseUrl)
      const what =
        `database ${decodeURIComponent(pathname.slice(1))} on ${host}, with ` +
        `${accountsOf(held.accounts)}, last changed ${held.changed?.toISOString() ?? 'never'}`
      if (!opts.replace) {
        throw new DumpError(
          `This instance already has accounts: ${what}. Restoring deletes everything in it; ` +
            'add --replace if that is what you want.',
        )
      }
      opts.say(`Replacing ${what}.`)
    }
    return { release: () => client.end() }
  } catch (error) {
    await client.end()
    throw error
  }
}

/** What is in the database: nothing, a CTWS, or anything else. */
async function contentsOf(
  client: Client,
  known: ReadonlySet<number>,
): Promise<'empty' | 'other' | { accounts: number; changed: Date | null }> {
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
  const { rows: users } = await client.query<{ accounts: number }>(
    'select count(*)::int as accounts from public.users',
  )
  const events = await client.query<{ there: boolean }>(
    "select to_regclass('public.events') is not null as there",
  )
  const changed = events.rows[0]!.there
    ? (await client.query<{ at: Date | null }>('select max(occurred_at) as at from public.events'))
        .rows[0]!.at
    : null
  return { accounts: users[0]!.accounts, changed }
}
