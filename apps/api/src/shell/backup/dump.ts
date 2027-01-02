import type { Writable } from 'node:stream'
import { Client } from 'pg'
import type { ObjectStore } from '../../platform/storage'
import { type Manifest, writeArchive } from './archive'
import { factsOf } from './facts'
import { ended, installedTool, type StartTool } from './tools'

export type DumpOptions = {
  databaseUrl: string
  /** Null when this server has no file storage: the dump then holds no files. */
  store: ObjectStore | null
  passphrase: string
  version: string
  commit: string | undefined
  out: Writable
  tool?: StartTool
}

/** The tables that let somebody in. One that an older database does not have yet is no error. */
const WAYS_IN = ['sessions', 'invitations', 'password_resets']

/**
 * Writes everything this instance holds to `out`, encrypted, while it goes on running. The
 * database and the list of files are read in one snapshot. Sessions, invitations and links for a new
 * password are left out: a dump must not hold a way in, and a restore must not bring back one that
 * was signed out, used or withdrawn since.
 *
 * `missing` counts files the database names and the dump lacks.
 */
export async function dump(opts: DumpOptions): Promise<{ manifest: Manifest; missing: number }> {
  const { store, tool = installedTool } = opts
  const client = new Client({ connectionString: opts.databaseUrl })
  // Idle once pg_dump has the snapshot. Losing it later costs nothing; before, the next query fails.
  client.on('error', () => undefined)
  await client.connect()
  try {
    await client.query('begin isolation level repeatable read read only')
    const { rows } = await client.query<{ snapshot: string; now: Date; migration: string }>(`
      select pg_export_snapshot() as snapshot, now() as now,
        (select max(created_at) from drizzle.__drizzle_migrations) as migration`)
    const { snapshot, now, migration } = rows[0]!
    const files = await client.query<{ key: string }>('select key from public.files order by key')
    const instance = await factsOf(client)
    const manifest: Manifest = {
      format: 1,
      createdAt: now.toISOString(),
      version: opts.version,
      commit: opts.commit ?? null,
      migration: Number(migration),
      files: store ? files.rows.length : 0,
      instance,
    }

    let missing = store ? 0 : files.rows.length
    await writeArchive(opts.out, opts.passphrase, async (archive, stopped) => {
      await archive.manifest(manifest)
      stopped.throwIfAborted()
      const child = tool(
        'pg_dump',
        [
          `--snapshot=${snapshot}`,
          '--format=plain',
          '--encoding=UTF8',
          '--no-owner',
          '--no-privileges',
          ...WAYS_IN.map((table) => `--exclude-table-data=public.${table}`),
        ],
        opts.databaseUrl,
      )
      const done = ended('pg_dump', child)
      // It may be saying nothing for a while, and would not learn that nobody reads it.
      stopped.addEventListener('abort', () => child.kill())
      try {
        await Promise.all([archive.database(child.stdout), done])
      } finally {
        child.kill()
      }
      if (!store) return
      for (const { key } of files.rows) {
        // Removed since the snapshot, or already missing before it.
        const file = await store.get(key)
        if (file) await archive.file(key, file.body)
        else missing++
      }
    })
    return { manifest, missing }
  } finally {
    await client.end()
  }
}
