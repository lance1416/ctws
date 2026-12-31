import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { DumpError } from './errors'

/** Starts one of Postgres's own programs on a database. */
export type StartTool = (
  name: 'pg_dump' | 'psql',
  args: string[],
  databaseUrl: string,
) => ChildProcessWithoutNullStreams

/** The programs as installed. The password goes in the environment: arguments show in `ps`. */
export const installedTool: StartTool = (name, args, databaseUrl) => {
  const url = new URL(databaseUrl)
  const password = decodeURIComponent(url.password)
  url.password = ''
  return spawn(name, [`--dbname=${url}`, ...args], {
    env: { PATH: process.env.PATH, ...(password ? { PGPASSWORD: password } : {}) },
  })
}

// Enough for the error and its context; a failing COPY can quote a very long line.
const KEEP = 4000

/** Settles when the program ends: with an error, in its own words, unless it ended well. */
export function ended(name: string, child: ChildProcessWithoutNullStreams): Promise<void> {
  let said = ''
  child.stderr.on('data', (data) => (said = (said + data).slice(0, KEEP)))
  return new Promise((resolve, reject) => {
    child.on('error', (error) => reject(new DumpError(`${name} could not start: ${error.message}`)))
    child.on('close', (code, signal) => {
      if (code === 0) resolve()
      else reject(new DumpError(`${name} failed (${code ?? signal}): ${said.trim()}`))
    })
  })
}
