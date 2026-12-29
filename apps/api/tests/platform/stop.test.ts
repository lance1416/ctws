import { spawn } from 'node:child_process'
import { createServer, type AddressInfo } from 'node:net'
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { withDatabase } from '../helpers/db'

/** Told to stop, the server closes and ends itself, rather than waiting to be killed. */

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0).reverse()) await stop()
})

async function freePort(): Promise<number> {
  const server = createServer()
  await new Promise<void>((done) => server.listen(0, done))
  const { port } = server.address() as AddressInfo
  await new Promise((done) => server.close(done))
  return port
}

describe('the server told to stop', () => {
  it.each(['SIGTERM', 'SIGINT'] as const)(
    'ends with no error on %s',
    async (signal) => {
      const database = await withDatabase()
      cleanups.push(database.stop)
      const port = await freePort()
      const server = spawn(process.execPath, ['--import', 'tsx', 'src/server.ts'], {
        cwd: join(import.meta.dirname, '../..'),
        env: { ...process.env, DATABASE_URL: database.connectionString, PORT: String(port) },
      })
      cleanups.push(async () => server.kill('SIGKILL'))
      let said = ''
      server.stderr.on('data', (data) => (said += data))
      const ended = new Promise<[number | null, NodeJS.Signals | null]>((done) =>
        server.on('exit', (code, by) => done([code, by])),
      )
      await expect
        .poll(
          () =>
            fetch(`http://127.0.0.1:${port}/api/v1/health`).then(
              (res) => res.status,
              () => 0,
            ),
          { timeout: 30_000, interval: 200 },
        )
        .toBe(200)

      server.kill(signal)
      expect(await ended, said).toEqual([0, null])
    },
    60_000,
  )
})
