import { parseArgs } from 'node:util'
import { parseEnv } from './platform/config'
import { knownMigrations } from './platform/db/migrations'
import { s3Store, storageConfig } from './platform/storage'
import { check, dump, DumpError, restore } from './shell/backup'

/**
 * Dumps and restores the whole instance, run by hand on the server (DEPLOY.md section 6). The dump
 * goes out on stdout and comes in on stdin, so it need not be kept on the server; words go to
 * stderr.
 */
const USAGE = `usage: node dist/data.js <command>, with DUMP_PASSPHRASE set

  dump > file                                  write everything, encrypted
  check < file                                 read a dump through, changing nothing
  restore [--replace] [--without-photos] < file  make this instance what the dump says

Restore only a file you made, or whose maker you trust: it can run programs on this server.`

// What age asks of a passphrase that has to stand against guessing offline.
const MIN_PASSPHRASE = 12

const say = (line: string) => console.error(line)
const photos = (n: number) => `${n} ${n === 1 ? 'photo' : 'photos'}`

async function run(): Promise<void> {
  const { positionals, values } = parseArgs({
    allowPositionals: true,
    options: { replace: { type: 'boolean' }, 'without-photos': { type: 'boolean' } },
  })
  const [command, ...rest] = positionals
  if (!command || !['dump', 'check', 'restore'].includes(command) || rest.length > 0) {
    throw new DumpError(USAGE)
  }
  const passphrase = process.env.DUMP_PASSPHRASE
  if (!passphrase) throw new DumpError('DUMP_PASSPHRASE is not set.')

  if (command === 'check') {
    const { manifest, files } = await check(process.stdin, passphrase)
    say(`Good: made ${manifest.createdAt} by CTWS ${manifest.version}, with ${photos(files)}.`)
    return
  }

  const env = parseEnv(process.env)
  const storage = storageConfig(process.env)
  const store = storage ? s3Store(storage) : null
  const { databaseUrl, version, commit } = env

  if (command === 'dump') {
    if (process.stdout.isTTY) throw new DumpError('Send the dump to a file: dump > ctws.age')
    if (passphrase.length < MIN_PASSPHRASE) {
      throw new DumpError(`DUMP_PASSPHRASE is too short: use ${MIN_PASSPHRASE} characters or more.`)
    }
    const out = process.stdout
    const made = await dump({ databaseUrl, store, passphrase, version, commit, out })
    say(`Dumped the database and ${photos(made.manifest.files - (store ? made.missing : 0))}.`)
    if (made.missing > 0) {
      say(
        `Not in the dump: ${photos(made.missing)} not in the file storage, removed while this ran ` +
          'or missing before.',
      )
    }
    return
  }

  const { manifest, files } = await restore({
    input: process.stdin,
    passphrase,
    databaseUrl,
    store,
    replace: values.replace ?? false,
    withoutPhotos: values['without-photos'] ?? false,
    known: knownMigrations(),
    say,
  })
  say(`Restored the database and ${photos(files)} from the dump made ${manifest.createdAt}.`)
  say('Start the api again. Everyone has to sign in again.')
}

try {
  await run()
} catch (error) {
  say(error instanceof Error ? error.message : String(error))
  process.exitCode = 1
  // A restore that stopped may still have a file waiting on stdin.
  process.stdin.destroy()
}
