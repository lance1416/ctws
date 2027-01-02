import { execFileSync, spawn } from 'node:child_process'
import { randomBytes, randomUUID } from 'node:crypto'
import { PassThrough, Readable, Writable } from 'node:stream'
import { sql } from 'drizzle-orm'
import sharp from 'sharp'
import { afterEach, describe, expect, inject, it } from 'vitest'
import { buildApp } from '../../src/app'
import { hubSource } from '../../src/modules'
import { closeDb, createDb } from '../../src/platform/db/client'
import { runMigrations } from '../../src/platform/db/migrate'
import { holdInUse } from '../../src/platform/db/inUse'
import { knownMigrations } from '../../src/platform/db/migrations'
import { type ObjectStore, StorageUnreachable } from '../../src/platform/storage'
import { check, dump, messageOf, parseCommand, restore } from '../../src/shell/backup'
import { type Manifest, writeArchive } from '../../src/shell/backup/archive'
import type { StartTool } from '../../src/shell/backup/tools'
import { sweepTeams } from '../../src/shell/teams'
import { createPerson, createProject, createTask } from '../helpers/builders'
import { migratedTo, withDatabase } from '../helpers/db'
import { ok, remove, send } from '../helpers/deletions'
import { appWithUser, type Harness, type Opts, secondUser, tasksOf } from '../helpers/harness'
import { addMember, inTeam, makeTeam } from '../helpers/teams'

/** A dump put into another instance gives the same instance; one that cannot be, changes nothing. */

const PASSPHRASE = 'correct horse battery staple'
const known = knownMigrations()

const cleanups: (() => Promise<unknown>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0).reverse()) await stop()
})

/** The Postgres programs inside the test server's container: this machine may have none. */
const port = () => new URL(inject('adminConnectionString')).port
let container: string | undefined
const tool: StartTool = (name, args, databaseUrl) => {
  container ??= execFileSync('docker', ['ps', '-q', '--filter', `publish=${port()}`])
    .toString()
    .trim()
  const url = new URL(databaseUrl)
  url.host = 'localhost:5432'
  return spawn('docker', ['exec', '-i', container, name, `--dbname=${url}`, ...args])
}

function memoryStore(): ObjectStore & { kept: Map<string, { body: Buffer; contentType: string }> } {
  const kept = new Map<string, { body: Buffer; contentType: string }>()
  return {
    kept,
    put: async (key, body, contentType) => void kept.set(key, { body, contentType }),
    get: async (key) => kept.get(key) ?? null,
    remove: async (key) => void kept.delete(key),
    probe: async () => 'ready',
  }
}

const photoKey = () => `avatars/${randomUUID()}/${randomUUID()}.webp`

/** Every row of every table, in a fixed order. */
async function contents(connectionString: string): Promise<Record<string, string[]>> {
  const db = createDb(connectionString)
  try {
    const tables = await db.execute<{ name: string }>(sql`
      select format('%I.%I', schemaname, tablename) as name from pg_tables
      where schemaname in ('public', 'drizzle') order by 1`)
    const all: Record<string, string[]> = {}
    for (const { name } of tables.rows) {
      const rows = await db.execute<{ r: string }>(
        sql.raw(`select t::text as r from ${name} t order by 1`),
      )
      all[name] = rows.rows.map((x) => x.r)
    }
    return all
  } finally {
    await closeDb(db)
  }
}

async function instance(email?: string, opts: Opts = {}): Promise<Harness> {
  const ctx = await appWithUser(email, opts)
  cleanups.push(ctx.stop)
  return ctx
}

/** The app on a database that was restored, with the account of `ctx` signed in again. */
async function appOn(
  ctx: Harness,
  connectionString: string,
  opts: Required<Pick<Opts, 'storage' | 'clock'>>,
) {
  const db = createDb(connectionString)
  const env = { ...ctx.env, databaseUrl: connectionString }
  const app = await buildApp({ env, db, modules: ctx.modules, hub: hubSource, ...opts })
  cleanups.push(async () => {
    await app.close()
    await closeDb(db)
  })
  return signedIn({ ...ctx, app, db, env })
}

/** `ctx` with a new session: a dump holds none. */
async function signedIn(ctx: Harness, email = 'p@example.com'): Promise<Harness> {
  const res = await ctx.app.inject({
    method: 'POST',
    url: '/api/v1/auth/login',
    headers: { 'x-ctws-client': 'web' },
    payload: { email, password: 'correct horse battery' },
  })
  expect(res.statusCode, res.body).toBe(200)
  const cookie = String(res.headers['set-cookie']).split(';')[0]!
  return { ...ctx, cookie, authed: { ...ctx.authed, cookie } }
}

/** A migrated database nothing is connected to: its own pool connects at its first query. */
async function empty(): Promise<string> {
  const database = await withDatabase()
  cleanups.push(database.stop)
  return database.connectionString
}

async function dumped(databaseUrl: string, store: ObjectStore | null = null) {
  const chunks: Buffer[] = []
  const out = new PassThrough()
  out.on('data', (c: Buffer) => chunks.push(c))
  const made = await dump({
    databaseUrl,
    store,
    passphrase: PASSPHRASE,
    version: 'v9.9.9',
    commit: 'abc',
    out,
    tool,
  })
  return { ...made, file: Buffer.concat(chunks) }
}

const putBack = (
  file: Buffer,
  databaseUrl: string,
  more: Partial<Parameters<typeof restore>[0]> = {},
) =>
  restore({
    // In pieces, as a pipe gives it.
    input: Readable.from(
      (function* () {
        for (let i = 0; i < file.length; i += 60_000) yield file.subarray(i, i + 60_000)
      })(),
    ),
    passphrase: PASSPHRASE,
    databaseUrl,
    store: null,
    replace: null,
    withoutPhotos: false,
    known,
    say: () => undefined,
    tool,
    ...more,
  })

describe('a dump', () => {
  it('restores to the same rows and photos, with nobody signed in, and can be dumped again', async () => {
    const ctx = await instance()
    const project = await createProject(ctx, '搬家 “quotes” \\. $$ \t tab')
    await createTask(ctx, project, "it's; drop table users; --")
    await createPerson(ctx)
    const store = memoryStore()
    // More than one part of the archive, and nothing gzip can shrink.
    const big = randomBytes(5 * 1024 * 1024)
    const key = photoKey()
    await store.put(key, big, 'image/webp')
    await ctx.db.execute(sql`
      insert into files (id, workspace_id, key, created_at)
      select gen_random_uuid(), id, k, now() from workspaces, (values (${key}), (${photoKey()})) v(k)`)
    await ctx.db.execute(sql`
      update tasks set notes = (select string_agg(md5(i::text), ' ') from generate_series(1, 200000) i)`)

    const first = await dumped(ctx.env.databaseUrl, store)
    expect(first.missing).toBe(1)
    expect(first.manifest).toMatchObject({ version: 'v9.9.9', commit: 'abc', files: 2 })

    const before = await contents(ctx.env.databaseUrl)
    expect(before['public.sessions']).toHaveLength(1)
    // Who signed in is no way in, and goes along.
    expect(before['public.trace_lines']).toHaveLength(1)
    const target = await empty()
    const there = memoryStore()
    await expect(putBack(first.file, target, { store: there })).resolves.toMatchObject({ files: 1 })
    expect(await contents(target)).toEqual({ ...before, 'public.sessions': [] })
    expect(there.kept.get(key)).toEqual({ body: big, contentType: 'image/webp' })

    const second = await dumped(target)
    const again = await empty()
    await putBack(second.file, again)
    expect(await contents(again)).toEqual({ ...before, 'public.sessions': [] })
  })

  it('of an older version restores as that version left it, and is then upgraded', async () => {
    const old = await migratedTo('0068_connect_ctws_addresses')
    cleanups.push(old.stop)
    await old.db.execute(sql`insert into users (id, email, password_hash, timezone, created_at)
      values (gen_random_uuid(), 'old@example.com', 'x', 'UTC', now())`)
    const { file } = await dumped(old.connectionString)

    const target = await empty()
    await putBack(file, target)
    expect(await contents(target)).toEqual(await contents(old.connectionString))

    await runMigrations(target)
    const now = await contents(target)
    expect(now['drizzle.__drizzle_migrations']).toHaveLength(known.size)
    expect(now['public.users']![0]).toContain('old@example.com')
  })

  it('holds what was deleted, which the app can then bring back', async () => {
    const store = memoryStore()
    const clock = () => new Date('2026-11-20T09:00:00Z')
    const ctx = await instance(undefined, { storage: store, clock })
    const { id: lena } = await createPerson(ctx, { name: 'Lena Fischer' })
    const image = { width: 200, height: 200, channels: 3, background: '#c00' } as const
    const photo = await ctx.app.inject({
      method: 'PUT',
      url: `/api/v1/people/${lena}/avatar?x=0&y=0&size=200`,
      headers: { ...ctx.authed, 'content-type': 'application/octet-stream' },
      payload: await sharp({ create: image }).png().toBuffer(),
    })
    expect(photo.statusCode, photo.body).toBe(200)
    const { id: to } = await createPerson(ctx)
    const message = (day: number, threadId?: string) =>
      ok<{ id: string; threadId: string }>(ctx, 'POST', '/communication', {
        direction: 'sent',
        channel: 'email',
        occurredAt: `2026-11-0${day}T10:00:00Z`,
        parties: [{ type: 'person', id: to, role: 'to' }],
        ...(threadId ? { threadId } : {}),
      })
    const first = await message(1)
    const second = await message(2, first.threadId)
    for (const [id, onDay, why] of [
      [first.id, '2027-01-03', 'keys'],
      [second.id, '2027-01-05', 'lease'],
    ] as const)
      await ok(ctx, 'PUT', `/reminders/communication/${id}`, { onDay, why })

    const alive = async (db: Harness['db']) => {
      const rows = await db.execute(sql`
        select to_jsonb(p) as row from people p union all
        select to_jsonb(m) from communications m union all
        select to_jsonb(r) from reminders r order by 1`)
      return rows.rows
    }
    const before = await alive(ctx.db)
    expect(before).toHaveLength(6)
    const deletions = [
      await remove(ctx, `/people/${lena}`),
      await remove(ctx, `/communication/${first.id}`),
    ]
    const lent = await ctx.db.execute(sql`select object_id, jsonb_array_length(parts) as n
      from reminders`)
    expect(lent.rows).toEqual([{ object_id: second.id, n: 2 }])

    const { file, missing } = await dumped(ctx.env.databaseUrl, store)
    expect(missing).toBe(0)
    const target = await empty()
    const there = memoryStore()
    await expect(putBack(file, target, { store: there })).resolves.toMatchObject({ files: 1 })
    const restored = await appOn(ctx, target, { storage: there, clock })
    for (const id of deletions) await ok(restored, 'POST', `/deletions/${id}/restore`)
    expect(await alive(restored.db)).toEqual(before)
    const { avatarId } = photo.json() as { avatarId: string }
    const shown = await restored.app.inject({
      url: `/api/v1/avatars/${avatarId}`,
      headers: restored.authed,
    })
    expect(shown.statusCode).toBe(200)
    expect(shown.rawPayload).toEqual([...store.kept.values()][0]!.body)
  })

  it('holds a team, who is in it and what was deleted there', async () => {
    const clock = () => new Date('2026-11-20T09:00:00Z')
    const member = await instance(undefined, { clock, env: { teams: true } })
    const owner = await secondUser(member, 'owner@example.com')
    await secondUser(member, 'outsider@example.com')
    const team = await makeTeam(member, owner)
    await addMember(member, team, member)
    const project = await createProject(inTeam(owner, team), 'Viewings')
    const kept = await createTask(inTeam(owner, team), project, 'Bring the keys')
    const deleted = await createTask(inTeam(member, team), project, 'Call the agent')
    const deletion = await remove(inTeam(member, team), `/tasks/${deleted}`)

    const before = await contents(member.env.databaseUrl)
    const { file } = await dumped(member.env.databaseUrl)
    const target = await empty()
    await putBack(file, target)
    expect(await contents(target)).toEqual({ ...before, 'public.sessions': [] })

    const restored = await appOn(member, target, { storage: memoryStore(), clock })
    const there = inTeam(restored, team)
    expect((await tasksOf(there, project)).map((t) => t.id)).toEqual([kept])
    await ok(there, 'POST', `/deletions/${deletion}/restore`)
    expect((await tasksOf(there, project)).map((t) => t.id)).toEqual([kept, deleted])
    const outsider = inTeam(await signedIn(restored, 'outsider@example.com'), team)
    const refused = await send(outsider, 'GET', `/tasks?projectId=${project}`)
    expect(refused.statusCode).toBe(403)
  })

  it('holds a deleted team, which its owner can then bring back', async () => {
    let now = new Date('2026-11-20T09:00:00Z')
    const clock = () => now
    const owner = await instance(undefined, { clock, env: { teams: true } })
    const team = await makeTeam(owner, owner)
    const project = await createProject(inTeam(owner, team), 'Viewings')
    const { undo } = await ok(inTeam(owner, team), 'POST', '/teams/this/remove', {
      name: 'Marsh Lane',
    })
    const { file } = await dumped(owner.env.databaseUrl)
    const [target, late] = [await empty(), await empty()]
    await putBack(file, target)
    await putBack(file, late)

    const restored = await appOn(owner, target, { storage: memoryStore(), clock })
    expect((await send(inTeam(restored, team), 'GET', '/projects')).statusCode).toBe(403)
    await ok(restored, 'POST', `/deletions/${undo.deletionId}/restore`)
    await ok(inTeam(restored, team), 'GET', `/projects/${project}`)

    // One that is put back after its days are over removes it, as the first would have.
    now = new Date('2026-12-21T09:00:00Z')
    const after = await appOn(owner, late, { storage: memoryStore(), clock })
    await sweepTeams(after.db, now)
    const { rows } = await after.db.execute(sql`select id from workspaces where kind = 'team'`)
    expect(rows).toEqual([])
  })

  it('holds no open invitation and no link for a new password', async () => {
    const ctx = await instance()
    const team = await makeTeam(ctx, ctx)
    await ctx.db.execute(sql`
      insert into invitations (id, workspace_id, token_hash, created_at, expires_at)
      values (${randomUUID()}, ${team}, 'a', now(), now() + interval '7 days')`)
    await ctx.db.execute(sql`
      insert into password_resets (token_hash, user_id, created_at, expires_at)
      select 'b', id, now(), now() + interval '1 day' from users`)

    const before = await contents(ctx.env.databaseUrl)
    expect(before['public.invitations']).toHaveLength(1)
    expect(before['public.password_resets']).toHaveLength(1)
    const { file } = await dumped(ctx.env.databaseUrl)
    const target = await empty()
    await putBack(file, target)
    expect(await contents(target)).toEqual({
      ...before,
      'public.sessions': [],
      'public.invitations': [],
      'public.password_resets': [],
    })
  })

  it('says when the instance was last used, whatever was done there', async () => {
    // Later than the database's own clock, which dates some rows.
    let now = new Date('2100-01-01T00:00:00Z')
    const ctx = await instance(undefined, { storage: memoryStore(), clock: () => now })
    const person = await createPerson(ctx)
    const image = { width: 200, height: 200, channels: 3, background: '#c00' } as const
    const photo = await sharp({ create: image }).png().toBuffer()
    const upload = async (url: string) => {
      const headers = { ...ctx.authed, 'content-type': 'application/octet-stream' }
      const url_ = `/api/v1${url}/avatar?x=0&y=0&size=200`
      const res = await ctx.app.inject({ method: 'PUT', url: url_, headers, payload: photo })
      expect(res.statusCode, res.body).toBe(200)
    }
    // A column of that name need not hold a time.
    await ctx.db.execute(sql`create table later (id int, created_at text, updated_at date)`)
    const acts = [
      () => ok(ctx, 'PUT', `/reminders/person/${person.id}`, { onDay: '2100-02-01', why: null }),
      () => ok(ctx, 'PATCH', '/auth/me', { timezone: 'Asia/Tokyo' }),
      () => upload('/me'),
      () => upload(`/people/${person.id}`),
    ]
    for (const act of acts) {
      now = new Date(now.getTime() + 2 * 3_600_000)
      await act()
      const { manifest } = await dumped(ctx.env.databaseUrl)
      expect(manifest.instance.lastUsed).toBe(now.toISOString())
    }
  })

  it('opens with the passphrase only, and shows nothing of what is in it', async () => {
    const ctx = await instance('someone@example.com')
    const { file } = await dumped(ctx.env.databaseUrl)
    expect(file.subarray(0, 21).toString()).toBe('age-encryption.org/v1')
    expect(file.includes('someone@example.com')).toBe(false)
    await expect(check(Readable.from([file]), PASSPHRASE, known)).resolves.toMatchObject({
      files: 0,
    })
    await expect(check(Readable.from([file]), 'not the passphrase', known)).rejects.toThrow(
      'The passphrase does not open this file.',
    )
  })

  it('fails when pg_dump fails, and leaves nothing that opens', async () => {
    const ctx = await instance()
    const chunks: Buffer[] = []
    const out = new PassThrough()
    out.on('data', (c: Buffer) => chunks.push(c))
    const broken: StartTool = (name, args, url) => tool(name, [...args, '--table=no_such'], url)
    await expect(
      dump({
        databaseUrl: ctx.env.databaseUrl,
        store: null,
        passphrase: PASSPHRASE,
        version: 'dev',
        commit: undefined,
        out,
        tool: broken,
      }),
    ).rejects.toThrow(/^pg_dump failed.*no matching tables/s)
    await expect(check(Readable.from([Buffer.concat(chunks)]), PASSPHRASE, known)).rejects.toThrow()
  })

  it('stops when there is nowhere left to write', async () => {
    const ctx = await instance()
    await ctx.db.execute(sql`create table filler as
      select md5(random()::text) from generate_series(1, 300000)`)
    let room = 200_000
    const out = new Writable({
      write: (chunk: Buffer, _enc, done) =>
        done((room -= chunk.length) < 0 ? new Error('no space left') : null),
    })
    await expect(
      dump({
        databaseUrl: ctx.env.databaseUrl,
        store: null,
        passphrase: PASSPHRASE,
        version: 'dev',
        commit: undefined,
        out,
        tool,
      }),
    ).rejects.toThrow('no space left')
  })

  /** Time for an error nobody listens for to surface, which fails the run. */
  const afterwards = () => new Promise((resolve) => setTimeout(resolve, 100))

  it('gives one error when the output fails while a part is being written', async () => {
    // Takes nothing for a while, so that everything before it is full, and then fails.
    const out = new Writable({
      write: (_chunk, _enc, done) => void setTimeout(done, 500, new Error('no space left')),
    })
    // Each piece fills a part of the database, so the second waits to be taken.
    const sql = [1, 2, 3].map(() => randomBytes(4 * 1024 * 1024))
    await expect(
      writeArchive(out, PASSPHRASE, (archive) => archive.database(Readable.from(sql))),
    ).rejects.toThrow('The dump could not be written: no space left')
    await afterwards()
  })

  it('stops pg_dump at once when the output fails', async () => {
    const ctx = await instance()
    // One that has said a little and then says nothing, as while it waits for a lock.
    const program = "process.stdout.write('-- begun\\n'); setInterval(() => {}, 1000)"
    let begun!: (child: ReturnType<StartTool>) => void
    const started = new Promise<ReturnType<StartTool>>((resolve) => (begun = resolve))
    const out = new Writable({
      write: (_chunk, _enc, done) => void started.then(() => done(new Error('no space left'))),
    })
    const dumping = dump({
      databaseUrl: ctx.env.databaseUrl,
      store: null,
      passphrase: PASSPHRASE,
      version: 'dev',
      commit: undefined,
      out,
      tool: () => {
        const child = spawn(process.execPath, ['-e', program])
        cleanups.push(async () => child.kill('SIGKILL'))
        begun(child)
        return child
      },
    })
    await expect(dumping).rejects.toThrow('no space left')
    const child = await started
    await expect.poll(() => child.signalCode, { timeout: 5000 }).toBe('SIGTERM')
  })
})

describe('a restore that cannot be done', () => {
  /** An instance with nothing connected to it, and a dump of another. */
  async function setup() {
    const source = await instance('source@example.com')
    await source.db.execute(sql`create table filler as
      select md5(random()::text) from generate_series(1, 100000)`)
    const { file } = await dumped(source.env.databaseUrl)
    const target = await empty()
    const db = createDb(target)
    await db.execute(sql`insert into users (id, email, password_hash, timezone, created_at)
      values (gen_random_uuid(), 'target@example.com', 'x', 'UTC', now())`)
    await closeDb(db)
    return { file, target, before: await contents(target) }
  }

  it('asks before it replaces an instance with accounts, then replaces all of it', async () => {
    const { file, target, before } = await setup()
    await expect(putBack(file, target)).rejects.toThrow(/already has accounts/)
    expect(await contents(target)).toEqual(before)
    await putBack(file, target, { replace: 'target@example.com' })
    const after = await contents(target)
    expect(after['public.users']).toHaveLength(1)
    expect(after['public.users']![0]).toContain('source@example.com')
  })

  it('changes nothing when the file is cut short or altered, wherever that is', async () => {
    const { file, target, before } = await setup()
    const altered = Buffer.from(file)
    altered[altered.length - 100]! ^= 1
    const early = Buffer.from(file)
    early[70_000]! ^= 1
    const cases = [
      file.subarray(0, file.length - 1),
      file.subarray(0, Math.floor(file.length / 2)),
      file.subarray(0, 100),
      Buffer.alloc(0),
      altered,
      early,
      Buffer.concat([file, Buffer.from('x')]),
    ]
    for (const bad of cases) {
      await expect(putBack(bad, target, { replace: 'target@example.com' })).rejects.toThrow(
        /damaged/,
      )
      expect(await contents(target)).toEqual(before)
    }
  })

  it('changes nothing when the database refuses the dump half way', async () => {
    const { file, target, before } = await setup()
    // psql ends at the first error; a statement it cannot run is put before the last one.
    const failing: StartTool = (name, args, url) => {
      const child = tool(name, args, url)
      const end = child.stdin.end.bind(child.stdin)
      child.stdin.end = ((text: string) => end(`select no_such;${text}`)) as typeof child.stdin.end
      return child
    }
    await expect(
      putBack(file, target, { replace: 'target@example.com', tool: failing }),
    ).rejects.toThrow(/psql failed.*no_such/s)
    expect(await contents(target)).toEqual(before)
  })

  it('changes nothing when it is killed half way', async () => {
    const { file, target, before } = await setup()
    const killed: StartTool = (name, args, url) => {
      const child = tool(name, args, url)
      child.stdin.end = (() => child.kill('SIGKILL')) as unknown as typeof child.stdin.end
      return child
    }
    await expect(
      putBack(file, target, { replace: 'target@example.com', tool: killed }),
    ).rejects.toThrow(/psql failed/)
    expect(await contents(target)).toEqual(before)
  })

  it('refuses while something is using the database', async () => {
    const { file, target } = await setup()
    const db = createDb(target)
    await db.execute(sql`select 1`)
    await expect(putBack(file, target, { replace: 'target@example.com' })).rejects.toThrow(
      /Stop the api first/,
    )
    await closeDb(db)
  })

  it('says what to do about a file that is no dump, and a store that refuses it', async () => {
    const { file, target } = await setup()
    await expect(putBack(Buffer.from('PGDMP'), target)).rejects.toThrow(/DEPLOY\.md section 5/)
    await expect(putBack(file.subarray(0, 9000), target)).rejects.toThrow(/use another dump/)

    const ctx = await instance()
    await ctx.db.execute(sql`insert into files (id, workspace_id, key, created_at)
      select gen_random_uuid(), id, ${photoKey()}, now() from workspaces`)
    const refusing = { ...memoryStore(), get: () => Promise.reject(new StorageUnreachable()) }
    const failed = await dumped(ctx.env.databaseUrl, refusing).catch(messageOf)
    expect(failed).toMatch(/refuses this server’s key or bucket/)
  })

  it('refuses a dump of a newer version, and photos with nowhere to go', async () => {
    const { file, target, before } = await setup()
    await expect(
      putBack(file, target, { replace: 'target@example.com', known: new Set() }),
    ).rejects.toThrow(/made by a newer CTWS \(v9\.9\.9\)/)
    const read = (of: ReadonlySet<number>) => check(Readable.from([file]), PASSPHRASE, of)
    expect((await read(new Set())).restorable).toBe(false)
    expect((await read(known)).restorable).toBe(true)
    const ctx = await instance()
    const key = photoKey()
    await ctx.db.execute(sql`insert into files (id, workspace_id, key, created_at)
      select gen_random_uuid(), id, ${key}, now() from workspaces`)
    const store = memoryStore()
    await store.put(key, Buffer.from('x'), 'image/webp')
    const withPhoto = await dumped(ctx.env.databaseUrl, store)
    await expect(
      putBack(withPhoto.file, target, { replace: 'target@example.com' }),
    ).rejects.toThrow(/1 photos?.*no file storage/s)
    expect(await contents(target)).toEqual(before)
    await putBack(withPhoto.file, target, { replace: 'target@example.com', withoutPhotos: true })
  })
})

describe('a file made to do harm', () => {
  const manifest = (migration = Math.max(...known)): Manifest => ({
    format: 1,
    createdAt: '2026-12-31T00:00:00.000Z',
    version: 'v9.9.9',
    commit: null,
    migration,
    files: 0,
    instance: { admin: null, accounts: 0, projects: 0, tasks: 0, notes: 0, lastUsed: null },
  })

  async function sealed(fill: Parameters<typeof writeArchive>[2]): Promise<Buffer> {
    const chunks: Buffer[] = []
    const out = new PassThrough()
    out.on('data', (c: Buffer) => chunks.push(c))
    await writeArchive(out, PASSPHRASE, fill)
    return Buffer.concat(chunks)
  }
  const holding = (text: string) =>
    sealed(async (archive) => {
      await archive.manifest(manifest())
      await archive.database(Readable.from([Buffer.from(text)]))
    })

  /** An instance with one account, and what is in it. */
  async function victim() {
    const ctx = await instance('victim@example.com')
    const { file } = await dumped(ctx.env.databaseUrl)
    const target = await empty()
    await putBack(file, target)
    return { target, before: await contents(target) }
  }

  it('gives psql no command, and ends no transaction but its own', async () => {
    const { target, before } = await victim()
    const own = '\\restrict abc\n'
    const cases: [string, RegExp][] = [
      ['\\! touch /tmp/ran\n', /restricted/],
      ['\\q\n', /restricted/],
      ["\\copy (select 1) to '/tmp/ran'\n", /restricted/],
      ['\\unrestrict abc\n\\! touch /tmp/ran\n', /psql failed/],
      [`${own}\\unrestrict abc\n\\! touch /tmp/ran\n`, /psql failed/],
      [`${own}select 1;\n${own}\\! touch /tmp/ran\n`, /psql failed/],
      ['commit;\nselect no_such;\n', /ends the transaction/],
      ['commit;\n', /ends the transaction/],
      ['rollback;\n', /ctws_restore/],
      ['rollback; begin;\n', /ctws_restore/],
    ]
    for (const [text, why] of cases) {
      const failed = putBack(await holding(text), target, { replace: 'victim@example.com' })
      await expect(failed, text).rejects.toThrow(why)
      await expect(failed, text).rejects.toThrow(/Nothing was changed/)
      expect(await contents(target), text).toEqual(before)
    }
    expect(() =>
      execFileSync('docker', ['exec', container!, 'ls', '/tmp/ran'], { stdio: 'pipe' }),
    ).toThrow()
  })

  it('drives no terminal with the words of its errors', async () => {
    const { target } = await victim()
    const text = `do $$ begin raise exception E'one\\ntwo \\x1b[2Jthree\\u202e'; end $$;\n`
    const failed = await putBack(await holding(text), target, {
      replace: 'victim@example.com',
    }).catch((e: Error) => e.message)
    expect(failed).toMatch(/one\ntwo \[2Jthree/)
    expect(failed).not.toMatch(/(?!\n)[\p{Cc}\p{Cf}]/u)
  })

  it('cannot unpack to more than a part, or name a key CTWS does not make', async () => {
    const { target } = await victim()
    const huge = await sealed(async (archive) => {
      await archive.manifest(manifest())
      await archive.database(Readable.from([Buffer.alloc(9 * 1024 * 1024, '-')]))
    })
    const wide = await sealed((archive) =>
      archive.manifest({ ...manifest(), version: 'v'.repeat(100_000) }),
    )
    for (const file of [huge, wide]) {
      await expect(putBack(file, target, { replace: 'victim@example.com' })).rejects.toThrow(
        /damaged/,
      )
    }
    for (const key of [
      '../x.webp',
      'avatars/x.webp',
      `other/${randomUUID()}/${randomUUID()}.webp`,
    ]) {
      await expect(sealed((archive) => archive.file(key, Buffer.from('x')))).rejects.toThrow(
        /cannot be put in a dump/,
      )
    }
  })
})

describe('the database a restore is given', () => {
  async function plain(...statements: string[]): Promise<string> {
    const target = await empty()
    const db = createDb(target)
    for (const one of statements) await db.execute(sql.raw(one))
    await closeDb(db)
    return target
  }

  it('may have no tables, and may not be another app’s', async () => {
    const source = await instance()
    const { file } = await dumped(source.env.databaseUrl)
    const gone = 'drop schema public cascade; drop schema drizzle cascade; create schema public'
    const bare = await plain(gone)
    await putBack(file, bare)
    expect((await contents(bare))['public.users']).toHaveLength(1)

    const others = [
      [gone, 'create table invoices (id int)'],
      ['create schema shop', 'create table shop.orders (id int)'],
      ['update drizzle.__drizzle_migrations set created_at = created_at - 1'],
    ]
    for (const statements of others) {
      const target = await plain(...statements)
      const before = await contents(target)
      await expect(putBack(file, target, { replace: 'p@example.com' })).rejects.toThrow(/not CTWS/)
      expect(await contents(target)).toEqual(before)
    }
  })

  it('is named beside the dump, and replaced only by the name of its first admin', async () => {
    const source = await instance('source@example.com')
    await createTask(source, await createProject(source), 'One')
    const { file } = await dumped(source.env.databaseUrl)
    const other = await instance('First@example.com')
    await secondUser(other, 'another@example.com')
    await createProject(other)
    await createProject(other)
    const target = await empty()
    await putBack((await dumped(other.env.databaseUrl)).file, target)
    const before = await contents(target)

    const both = [
      `here:     first@example.com, 2 accounts, 2 projects, 0 tasks, 0 notes, last used 20`,
      `(database ${new URL(target).pathname.slice(1)} on `,
      'the dump: source@example.com, 1 account, 1 project, 1 task, 0 notes, last used 20',
    ]
    for (const replace of [null, 'another@example.com']) {
      const refused = await putBack(file, target, { replace }).catch((e: Error) => e.message)
      for (const part of [...both, 'add: --replace first@example.com', 'Nothing was changed'])
        expect(refused).toContain(part)
    }
    expect(await contents(target)).toEqual(before)

    const said: string[] = []
    const say = (line: string) => said.push(line)
    await putBack(file, target, { replace: ' First@Example.com', say })
    for (const part of both) expect(said[0]).toContain(part)
    expect(said[1]).toMatch(/began at \d{8}T\d{6}Z\. To go back, use the last file .* before/)
    expect((await contents(target))['public.users']![0]).toContain('source@example.com')
  })

  it('is refused while a server runs on it, and refuses a server while it is restored', async () => {
    const { file } = await dumped((await instance()).env.databaseUrl)
    const target = await empty()
    const release = await holdInUse(target)
    const second = await holdInUse(target)
    await second()
    await expect(putBack(file, target)).rejects.toThrow(/Stop the api first/)
    await release()

    let refused: unknown
    let alsoRefused: unknown
    const during: StartTool = (name, args, url) => {
      const child = tool(name, args, url)
      const end = child.stdin.end.bind(child.stdin)
      child.stdin.end = ((text: string) => {
        void holdInUse(target)
          .catch((error: unknown) => (refused = error))
          .then(() => putBack(file, target))
          .catch((error: unknown) => (alsoRefused = error))
          .then(() => end(text))
      }) as unknown as typeof child.stdin.end
      return child
    }
    await putBack(file, target, { tool: during })
    expect(String(refused)).toMatch(/being restored/)
    expect(String(alsoRefused)).toMatch(/Another restore is running/)
    await (
      await holdInUse(target)
    )()
  })
})

describe('the command', () => {
  it('is read as it was meant', () => {
    expect(parseCommand(['dump'])).toMatchObject({ command: 'dump' })
    expect(parseCommand(['restore', '--without-photos', '--replace', 'a@example.com'])).toEqual({
      command: 'restore',
      replace: 'a@example.com',
      withoutPhotos: true,
    })
    expect(parseCommand(['restore'])).toMatchObject({ replace: null, withoutPhotos: false })
  })

  it.each([
    [],
    ['backup'],
    ['restore', 'ctws.age'],
    ['restore', '--repalce', 'a@example.com'],
    ['restore', '--replace'],
    ['restore', '--replace', ' '],
    ['restore', '--replace='],
    ['dump', '--without-photos'],
  ])('is answered with the usage when it is not understood: %j', (...args) => {
    expect(() => parseCommand(args)).toThrow(/^usage: /)
  })
})
