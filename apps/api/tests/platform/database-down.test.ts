import { connect, createServer, type AddressInfo, type Socket } from 'node:net'
import { sql } from 'drizzle-orm'
import { Client } from 'pg'
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from '../../src/app'
import { apiModules, hubSource } from '../../src/modules'
import { parseEnv } from '../../src/platform/config'
import { closeDb, createDb, type Limits } from '../../src/platform/db/client'
import { withDatabase } from '../helpers/db'

/** A database that restarts or stops answering is waited for a while, then said to be away. */

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0).reverse()) await stop()
})

/** Stands between the api and Postgres, and can stop passing anything on. */
async function between(connectionString: string) {
  const target = new URL(connectionString)
  const sockets = new Set<Socket>()
  let held = false
  const server = createServer((near) => {
    const far = connect(Number(target.port), target.hostname)
    for (const [from, to] of [
      [near, far],
      [far, near],
    ] as const) {
      sockets.add(from)
      from.on('data', (data) => to.write(data))
      from.on('error', () => {})
      from.on('close', () => {
        sockets.delete(from)
        to.destroy()
      })
      if (held) from.pause()
    }
  })
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
  cleanups.push(async () => {
    for (const socket of sockets) socket.destroy()
    await new Promise((done) => server.close(done))
  })
  const url = new URL(connectionString)
  url.hostname = '127.0.0.1'
  url.port = String((server.address() as AddressInfo).port)
  return {
    url: url.toString(),
    hold: () => {
      held = true
      for (const socket of sockets) socket.pause()
    },
    pass: () => {
      held = false
      for (const socket of sockets) socket.resume()
    },
    /** The connections there are now are lost for good, unheard; new ones work. */
    cut: () => {
      for (const socket of sockets) socket.pause()
    },
  }
}

const SHORT: Limits = { connectionTimeoutMillis: 500, statement_timeout: 300, query_timeout: 600 }

async function setup() {
  const real = await withDatabase()
  cleanups.push(real.stop)
  const proxy = await between(real.connectionString)
  const db = createDb(proxy.url, SHORT)
  // Held connections never answer a goodbye.
  cleanups.push(async () => {
    proxy.pass()
    await closeDb(db)
  })
  const env = { ...parseEnv({ DATABASE_URL: proxy.url }), authRegistration: 'open' as const }
  const app = await buildApp({ env, db, modules: apiModules({}), hub: hubSource })
  await app.ready()
  cleanups.push(() => app.close())
  const registered = await app.inject({
    method: 'POST',
    url: '/api/v1/auth/register',
    headers: { 'x-ctws-client': 'web' },
    payload: { email: 'me@example.com', password: 'a long passphrase here', timezone: 'UTC' },
  })
  expect(registered.statusCode, registered.body).toBe(201)
  const cookie = String(registered.headers['set-cookie']).split(';')[0]!
  const me = () => app.inject({ method: 'GET', url: '/api/v1/auth/me', headers: { cookie } })
  const health = async () => (await app.inject({ method: 'GET', url: '/api/v1/health' })).json()
  return { app, db, proxy, me, health, real }
}

/** Ends every other connection to the database, as a restart does (57P01). */
async function endConnections(connectionString: string) {
  const admin = new Client({ connectionString })
  await admin.connect()
  await admin.query(
    `select pg_terminate_backend(pid) from pg_stat_activity
     where datname = current_database() and pid <> pg_backend_pid()`,
  )
  await admin.end()
  await new Promise((done) => setTimeout(done, 200))
}

describe('a database that ends its connections', () => {
  it('leaves the api up, and the next request is answered', async () => {
    const { me, real } = await setup()
    expect((await me()).statusCode).toBe(200)
    await endConnections(real.connectionString)
    expect((await me()).statusCode).toBe(200)
  })

  it('ends a transaction in hand with an error, not the process', async () => {
    const { db, me, real } = await setup()
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(sql`select 1`)
        await endConnections(real.connectionString)
        await tx.execute(sql`select 1`)
      }),
    ).rejects.toThrow()
    expect((await me()).statusCode).toBe(200)
  })
})

describe('a database that stops answering', () => {
  it('is answered 503 in a while, and served again once it answers', async () => {
    const { proxy, me } = await setup()
    proxy.hold()
    const res = await me()
    expect(res.statusCode, res.body).toBe(503)
    expect(res.json().detail).toBe('Can’t reach the server. Try again.')
    proxy.pass()
    expect((await me()).statusCode).toBe(200)
  })

  it('keeps no connection from the transactions that could not begin', async () => {
    const { db, proxy, me } = await setup()
    await me()
    proxy.hold()
    // More of them than the pool holds.
    const tried = await Promise.allSettled(
      Array.from({ length: 24 }, () => db.transaction((tx) => tx.execute(sql`select 1`))),
    )
    expect(tried.map((t) => t.status)).toEqual(Array(24).fill('rejected'))
    proxy.pass()
    await expect(db.transaction((tx) => tx.execute(sql`select 1`))).resolves.toBeDefined()
  })

  it('keeps no connection lost in the middle of a transaction', async () => {
    const { proxy } = await setup()
    // Apart from the app, whose own work at the start could have a second connection to lose.
    const db = createDb(proxy.url, SHORT)
    cleanups.push(() => closeDb(db))
    await expect(
      db.transaction(async (tx) => {
        await tx.execute(sql`select 1`)
        proxy.cut()
        await tx.execute(sql`select 1`)
      }),
    ).rejects.toThrow()
    // Every one of them, the connection the transaction had included.
    const after = Array.from({ length: 12 }, () => db.execute(sql`select 1`))
    await expect(Promise.all(after)).resolves.toHaveLength(12)
  })

  it('is not said to be ok, and the check is still answered', async () => {
    const { proxy, health } = await setup()
    expect(await health()).toMatchObject({ status: 'ok', database: 'ok' })
    proxy.hold()
    expect(await health()).toMatchObject({ status: 'degraded', database: 'down' })
    proxy.pass()
    expect(await health()).toMatchObject({ status: 'ok', database: 'ok' })
  })

  it('gives each statement of a transaction its own time, asked for at once or not', async () => {
    const { db } = await setup()
    const nap = sql`select pg_sleep(0.25)`
    await expect(
      db.transaction((tx) => Promise.all([tx.execute(nap), tx.execute(nap), tx.execute(nap)])),
    ).resolves.toHaveLength(3)
  })

  it('gives up on a statement that runs too long, and keeps the connection', async () => {
    const { db } = await setup()
    await expect(db.execute(sql`select pg_sleep(1)`)).rejects.toThrow()
    await expect(db.execute(sql`select 1`)).resolves.toBeDefined()
  })
})
