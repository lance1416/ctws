import { parseArgs } from 'node:util'
import { DumpError } from './errors'

const USAGE = `usage: node dist/data.js <command>, with DUMP_PASSPHRASE set

  dump > file       write everything, encrypted
  check < file      read a dump through, changing nothing
  restore < file    make this instance what the dump says
    --replace <e-mail>   also when it has accounts: all of it is deleted first. The e-mail is
                         that of its first admin; restore without this says what is in it
    --without-photos     leave out the photos and link pictures

Restore only a file you made, or whose maker you trust: it can run programs on this server.`

const COMMANDS = ['dump', 'check', 'restore'] as const

/** What was asked for at the terminal; anything not understood is answered with the usage. */
export function parseCommand(args: string[]) {
  let parsed
  try {
    parsed = parseArgs({
      args,
      allowPositionals: true,
      options: { replace: { type: 'string' }, 'without-photos': { type: 'boolean' } },
    })
  } catch {
    throw new DumpError(USAGE)
  }
  const { positionals, values } = parsed
  const command = COMMANDS.find((c) => c === positionals[0])
  const isForRestore = Object.keys(values).length > 0
  const isBlank = values.replace?.trim() === ''
  if (!command || positionals.length > 1 || isBlank || (isForRestore && command !== 'restore')) {
    throw new DumpError(USAGE)
  }
  return {
    command,
    replace: values.replace ?? null,
    withoutPhotos: values['without-photos'] ?? false,
  }
}
