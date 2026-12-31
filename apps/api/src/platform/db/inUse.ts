import { Client } from 'pg'

/**
 * Shared by every server on a database for as long as it runs, and held alone by a restore, so
 * neither starts under the other. Open connections do not tell: a quiet server's pool has none.
 */
const IN_USE = 7_301_010

const RETRY_MS = 5_000

async function taken(client: Client, how: '' | '_shared'): Promise<boolean> {
  const { rows } = await client.query<{ got: boolean }>(
    `select pg_try_advisory_lock${how}(${IN_USE}) as got`,
  )
  return rows[0]!.got
}

/** Takes the lock alone on `client`, until its connection ends; false while a server runs. */
export const takeAlone = (client: Client): Promise<boolean> => taken(client, '')

/**
 * Says this database has a server, on a connection of its own that is made again when it is lost.
 * Throws while a restore is running: started again later, the server finds what it restored.
 */
export async function holdInUse(connectionString: string): Promise<() => Promise<void>> {
  let client: Client
  let timer: NodeJS.Timeout | undefined
  let released = false

  const hold = async (): Promise<boolean> => {
    const next = new Client({ connectionString, keepAlive: true, connectionTimeoutMillis: 10_000 })
    next.on('error', () => undefined)
    try {
      await next.connect()
      if (!(await taken(next, '_shared'))) {
        await next.end()
        return false
      }
    } catch (error) {
      await next.end().catch(() => undefined)
      throw error
    }
    client = next
    next.on('end', again)
    if (released) await next.end()
    return true
  }
  const again = () => {
    if (released) return
    timer = setTimeout(() => {
      hold().then(
        (held) => held || again(),
        () => again(),
      )
    }, RETRY_MS)
    timer.unref()
  }

  if (!(await hold()))
    throw new Error('The database is being restored. Start again when it is done.')
  return async () => {
    released = true
    clearTimeout(timer)
    await client.end()
  }
}
