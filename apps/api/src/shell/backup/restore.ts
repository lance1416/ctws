import { once } from 'node:events'
import type { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import type { ObjectStore } from '../../platform/storage'
import { type Manifest, openArchive } from './archive'
import { DumpError, messageOf, NO_STORAGE } from './errors'
import { restoreScript, withoutOwnRestrict } from './script'
import { claim } from './target'
import { ended, installedTool, type StartTool } from './tools'

export type RestoreOptions = {
  input: Readable
  passphrase: string
  databaseUrl: string
  store: ObjectStore | null
  /** The first admin's e-mail of a CTWS with accounts, to replace that one. */
  replace: string | null
  /** Go on without the dump's files when this server has nowhere to keep them. */
  withoutPhotos: boolean
  /** The migrations this build has. */
  known: ReadonlySet<number>
  /** Told what is about to be replaced, and with what; and then the way back. */
  say: (line: string) => void
  tool?: StartTool
}

/** compose.prod.yaml writes a backup before this command starts, and names it by its time. */
function wayBack(began: Date): string {
  const time = began.toISOString().replace(/[-:]|\.\d+/g, '')
  return (
    `This restore began at ${time}. To go back, use the last file in the backups volume from ` +
    'before that time, not the newest: DEPLOY.md section 6, “Go back”.'
  )
}

/** A store that was started along with this command may need a moment. */
async function answering(store: ObjectStore): Promise<void> {
  for (let tries = 0; tries < 10; tries++) {
    if ((await store.probe()) === 'ready') return
    await sleep(1000)
  }
  throw new DumpError(NO_STORAGE)
}

/**
 * Makes the database what the dump says, all of it or nothing: the old contents are dropped and
 * the dump read in one transaction, which is committed only once the file is known to be whole.
 * Files are written to the store as they come. A key is never written with other bytes, so a
 * restore that then stops has changed no file, and at most added some that nothing names.
 */
export async function restore(
  opts: RestoreOptions,
): Promise<{ manifest: Manifest; files: number }> {
  let stage: 'before' | 'files' | 'committing' = 'before'
  try {
    return await run(opts, (s) => (stage = s))
  } catch (error) {
    const outcome = {
      before: 'Nothing was changed.',
      files:
        'The database was not changed. Photos from the dump may have been added to the file ' +
        'storage, where nothing uses them.',
      committing:
        'The connection was lost at the last step. The database holds either all of the dump or ' +
        'what it held before: start the api and look.',
    }[stage]
    throw new DumpError(`${messageOf(error)}\n${outcome}`, { cause: error })
  }
}

async function run(
  opts: RestoreOptions,
  at: (stage: 'before' | 'files' | 'committing') => void,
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
        'first, or add --without-photos to restore everything but photos and link pictures.',
    )
  }
  if (manifest.files > 0 && store) await answering(store)
  const target = await claim(opts.databaseUrl, { ...opts, dumped: manifest.instance })
  try {
    const script = restoreScript()
    const psql = tool(
      'psql',
      ['--no-psqlrc', '--quiet', '--tuples-only', '--set=ON_ERROR_STOP=1'],
      opts.databaseUrl,
    )
    let output = ''
    psql.stdout.on('data', (data) => (output = (output + data).slice(-1000)))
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
      const sql = withoutOwnRestrict()
      await send(script.start)
      for await (const part of parts) {
        if (part.kind === 'database') await send(sql.push(part.body))
        else if (store) {
          at('files')
          await store.put(part.key, part.body, 'image/webp')
          files++
        }
      }
      await send(sql.end())
      psql.stdin.end(script.finish)
      await done
    } catch (error) {
      // An error in the script ends psql with 3, before the commit; anything else may be after it.
      if (psql.stdin.writableEnded && psql.exitCode !== 3) at('committing')
      // Gone without a commit, so the database is as it was.
      psql.kill('SIGKILL')
      throw error
    }
    if (!script.committed(output)) {
      throw new DumpError('The dump did not run to its end.')
    }
    if (target.replacesAt) opts.say(wayBack(target.replacesAt))
    return { manifest, files }
  } finally {
    await target.release()
  }
}

/**
 * Reads a whole dump and changes nothing: that it opens, is complete, and what it is.
 * `restorable` is false for one of a newer version, which this build's `restore` refuses.
 */
export async function check(input: Readable, passphrase: string, known: ReadonlySet<number>) {
  const { manifest, parts } = await openArchive(input, passphrase)
  let files = 0
  for await (const part of parts) if (part.kind === 'file') files++
  return { manifest, files, restorable: known.has(manifest.migration) }
}
