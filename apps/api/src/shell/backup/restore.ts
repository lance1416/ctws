import { once } from 'node:events'
import type { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { Client } from 'pg'
import type { ObjectStore } from '../../platform/storage'
import { bytesOf, type Manifest, openArchive } from './archive'
import { DumpError } from './errors'
import { ended, installedTool, type StartTool } from './tools'

export type RestoreOptions = {
  input: Readable
  passphrase: string
  databaseUrl: string
  store: ObjectStore | null
  /** Replace a database that has accounts in it. */
  replace: boolean
  /** Go on without the dump's files when this server has nowhere to keep them. */
  withoutPhotos: boolean
  /** The migrations this build has. */
  known: ReadonlySet<number>
  tool?: StartTool
}

/** Everything goes, in the transaction the dump is then read into. */
const CLEAR = `
begin;
set local client_min_messages = warning;
set local lock_timeout = '10s';
do $$
declare s name;
begin
  for s in select nspname from pg_namespace
    where nspname <> 'information_schema' and nspname !~ '^pg_'
  loop execute format('drop schema %I cascade', s);
  end loop;
end $$;
create schema public;
`

/** Refuses a database in use, and one with accounts in it unless told to replace it. */
async function checkTarget(databaseUrl: string, replace: boolean): Promise<void> {
  const client = new Client({ connectionString: databaseUrl })
  await client.connect()
  try {
    const { rows } = await client.query<{ others: number; users: boolean }>(`
      select to_regclass('public.users') is not null as users,
        (select count(*)::int from pg_stat_activity
          where datname = current_database() and pid <> pg_backend_pid()
            and backend_type = 'client backend') as others`)
    if (rows[0]!.others > 0) {
      throw new DumpError('The database is in use. Stop the api first, then restore.')
    }
    if (replace || !rows[0]!.users) return
    const { rowCount } = await client.query('select 1 from public.users limit 1')
    if (rowCount) {
      throw new DumpError(
        'This instance already has accounts. Restoring deletes everything in it; ' +
          'add --replace if that is what you want.',
      )
    }
  } finally {
    await client.end()
  }
}

/** A store that was started along with this command may need a moment. */
async function answering(store: ObjectStore): Promise<void> {
  for (let tries = 0; tries < 10; tries++) {
    if ((await store.probe()) === 'ready') return
    await sleep(1000)
  }
  throw new DumpError('The file storage isn’t answering. Start it, then restore.')
}

/**
 * Makes the database what the dump says, all of it or nothing: the old contents are dropped and
 * the dump read in one transaction, which is committed only once the file is known to be whole.
 * Files are written to the store as they come. Their keys are never reused, so a restore that
 * then stops leaves files nothing names, and no file changed.
 */
export async function restore(
  opts: RestoreOptions,
): Promise<{ manifest: Manifest; files: number }> {
  const { store, tool = installedTool } = opts
  const { manifest, parts } = await openArchive(opts.input, opts.passphrase)
  if (!opts.known.has(manifest.migration)) {
    throw new DumpError(
      `This dump was made by a newer CTWS (${manifest.version}). Restore it with that version.`,
    )
  }
  if (manifest.files > 0 && !store && !opts.withoutPhotos) {
    throw new DumpError(
      `The dump has ${manifest.files} photos, and this server has no file storage. Set it up ` +
        'first, or add --without-photos to restore everything else.',
    )
  }
  if (manifest.files > 0 && store) await answering(store)
  await checkTarget(opts.databaseUrl, opts.replace)

  const psql = tool(
    'psql',
    ['--no-psqlrc', '--quiet', '--output=/dev/null', '--set=ON_ERROR_STOP=1'],
    opts.databaseUrl,
  )
  psql.stdout.resume()
  // Writing to a psql that stopped fails too; why it stopped is what `done` says.
  psql.stdin.on('error', () => undefined)
  const done = ended('psql', psql)
  done.catch(() => undefined)
  const send = async (sql: string | Buffer) => {
    if (psql.stdin.write(sql)) return
    await Promise.race([once(psql.stdin, 'drain').catch(() => done), done])
  }

  let files = 0
  try {
    await send(CLEAR)
    for await (const part of parts) {
      const body = await bytesOf(part.body)
      if (part.kind === 'database') await send(body)
      else if (store) {
        await store.put(part.key, body, part.contentType)
        files++
      }
    }
    psql.stdin.end('\ncommit;\n')
    await done
  } catch (error) {
    // Gone without a commit, so the database is as it was.
    psql.kill('SIGKILL')
    throw error
  }
  return { manifest, files }
}

/** Reads a whole dump and changes nothing: that it opens, is complete, and what it is. */
export async function check(input: Readable, passphrase: string) {
  const { manifest, parts } = await openArchive(input, passphrase)
  let files = 0
  for await (const part of parts) {
    await bytesOf(part.body)
    if (part.kind === 'file') files++
  }
  return { manifest, files }
}
