import { createHash } from 'node:crypto'
import { href, type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import type { z } from 'zod'
import {
  type Ask,
  ASKS,
  ENDPOINTS,
  HELD,
  type Ids,
  idsOfNothing,
  type Name,
  PASSWORD,
  TODAY,
} from '../helpers/asks'
import { ok, rowsOfAll } from '../helpers/deletions'
import { appWithUser, type Harness, secondUser } from '../helpers/harness'
import { everything } from '../helpers/snapshot'
import { addMember, inTeam, removeMember } from '../helpers/teams'
import { onTheWire } from '../helpers/wire'
import {
  accountPhoto,
  fill,
  filledTeam,
  fillMore,
  memoryStore,
  reportMigration,
  setPhoto,
} from '../helpers/worlds'

/**
 * Nobody sees anything of another person, of a team they are not in, or of their own other place.
 * Two instances run by one clock. In `alone` each asker has things only in the one place that
 * he asks in. In `beside` he has more of them in his other place too, and there is A, with a team,
 * full of things. The same requests go to both, and every answer must be equal: a title, a count,
 * a total, an order or a status that the rest changed is a difference, whichever it is. Two of the
 * askers are in the team of each other, in both instances, and have private things only in `beside`.
 */

const NOW = new Date(`${TODAY}T10:00:00Z`)
/** In every text of everybody, so that a search of one's own things would find all the others. */
const COMMON = 'zzmine'
const A_NAME = 'zzaprivate'
const NEVER = '00000000-0000-7000-8000-000000000000' as WorkspaceId
const NOT_A_MEMBER = 'urn:ctws:problem:not-a-member'
const PRIVATE_ONLY = 'urn:ctws:problem:private-only'
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g

/**
 * Reads first, then writes, the reads again for what the writes left, and deletes from the last
 * kind to the first: a project goes last.
 */
const STEPS = (() => {
  const all = Object.keys(ASKS) as Name[]
  const by = (...methods: string[]) =>
    all.filter((n) => methods.includes(ENDPOINTS[n].method) && n !== 'auth.logout')
  const step = (again: string) => (name: Name) => [name, again] as const
  return [
    ...[...by('GET'), ...by('POST', 'PUT', 'PATCH')].map(step('')),
    ...by('GET').map(step(' after the writes')),
    ...[...by('DELETE').reverse(), 'auth.logout' as const].map(step('')),
  ]
})()

const WHERE = ['private', 'own team'] as const
type Where = (typeof WHERE)[number]
/** `by` is the account that filled it. */
type Place = { id: WorkspaceId; ids: Ids; by: string }
type Places = Record<Where, Place>
/** Somebody with an account, and the place in which he asks. */
type Person = { ctx: Harness; email: string; user: string; asked: Where } & Places

/** A person for each place, as what is asked in one may change what is his in both. */
const ASKERS = {
  b: 'private',
  c: 'own team',
  // These two were in the team of A, and are not any more.
  d: 'private',
  e: 'own team',
  // Only for the last questions, whose answers differ.
  f: 'private',
} as const satisfies Record<string, Where>
type Asker = keyof typeof ASKERS
/** Who is in the team of whom: C owns both teams, and E is a member. */
const MATES: Partial<Record<Asker, Asker>> = { c: 'e', e: 'c' }
const NAMES = Object.keys(ASKERS) as Asker[]
/** What one instance has: who asks, and A's places or, in `alone`, ids that never were. */
type World = { ctx: Harness; clock: Clock; a: Places; askers: Record<Asker, Person> }

const wordOf = (name: string, where: Where) => `zz${name}${where.replace('own ', '')}`
const sharedOf = (name: string) => `shared-${name}`
const otherThan = (where: Where): Where => (where === 'private' ? 'own team' : 'private')
/** These show a picture on any page to whoever is in its workspace. */
const ACCOUNT_WIDE: readonly Name[] = ['files.get', 'photos.get']
/** The endpoints that do not read which workspace the page shows. */
const isForAccount = (name: Name) => name.startsWith('auth.') || ENDPOINTS[name].space === 'account'

type Filling = (own: Harness, mark: string) => Promise<Ids>

/** An account with places filled so; one that is not has ids that never were. */
async function personOf(
  { ctx, clock }: Pick<World, 'ctx' | 'clock'>,
  name: string,
  asked: Where,
  filling: (where: Where) => Filling | null,
): Promise<Person> {
  const email = `${name}@example.com`
  // Each step at its own time, however much the one before it made.
  const start = 2000 * ['a', ...NAMES].indexOf(name)
  clock.set(start)
  // A has another zone than the others, for a day that is read in the wrong one.
  const own = await secondUser(ctx, email, name === 'a' ? 'Pacific/Auckland' : 'Europe/London')
  const me = await ok<{ id: string; workspaceId: WorkspaceId }>(own, 'GET', '/auth/me')
  const markOf = (where: Where) => `${wordOf(name, where)} ${COMMON}`
  const nothing = (where: Where) => ({ id: NEVER, ids: idsOfNothing(markOf(where)), by: me.id })

  clock.set(start + 500)
  const inPrivate = await filling('private')?.(own, markOf('private'))
  clock.set(start + 1000)
  const fillTeam = filling('own team')
  const team = fillTeam && (await filledTeam(ctx, me.id, markOf('own team'), fillTeam))
  const places = {
    private: { ...nothing('private'), id: me.workspaceId, ...(inPrivate && { ids: inPrivate }) },
    'own team': team ? { ...team, by: team.ids.user } : nothing('own team'),
  }
  clock.set(start + 1500)
  // The one thing of the private place that the account's own page tells.
  if (!inPrivate) await reportMigration(own, markOf('private'), me.id)
  const photo = await accountPhoto(own, markOf('private'))
  for (const where of WHERE) Object.assign(places[where].ids, { user: me.id, ...photo })
  return { ctx: own, email, user: me.id, asked, ...places }
}

/**
 * A clock that only requests move, each by a millisecond: things of one instant have no order, and
 * could come in another one in each instance. All is over within the minute that an Undo lasts.
 */
type Clock = { now: () => Date; set: (ms: number) => void }

/** An instance, run by an account of its own, so that nobody here is its admin. */
async function instance(store: ReturnType<typeof memoryStore>) {
  let at = 0
  const clock: Clock = { now: () => new Date(NOW.getTime() + at), set: (ms) => void (at = ms) }
  const ctx = await appWithUser('host@example.com', {
    clock: clock.now,
    storage: store.store,
    env: { authRateLimitMax: 10_000, authCeiling: 10_000 },
  })
  const inject = ctx.app.inject.bind(ctx.app) as (asked: object) => unknown
  ctx.app.inject = ((asked: object) => {
    at += 1
    return inject(asked)
  }) as never
  return { ctx, clock }
}

/** One after the other, so that both instances make everything in the same order. */
async function askersIn(
  at: Pick<World, 'ctx' | 'clock'>,
  hasMore: boolean,
): Promise<Record<Asker, Person>> {
  const out: Partial<Record<Asker, Person>> = {}
  for (const name of NAMES) {
    const asked = ASKERS[name]
    out[name] = await personOf(at, name, asked, (where) => {
      if (where === asked) return (own, mark) => fill(own, mark, sharedOf(name))
      return hasMore ? (own, mark) => full(own, mark, [sharedOf(name)]) : null
    })
  }
  return out as Record<Asker, Person>
}

/** Puts C and E in both of their teams. */
async function joinMates(ctx: Harness, { c, e }: World['askers']): Promise<void> {
  await addMember(ctx, c['own team'].id, e.ctx)
  await removeMember(ctx, e['own team'].id, e.ctx)
  await addMember(ctx, e['own team'].id, e.ctx)
  await addMember(ctx, e['own team'].id, c.ctx, 'owner')
}

/** All that there can be in one place. */
async function full(own: Harness, mark: string, shared: readonly string[]): Promise<Ids> {
  const ids = await fill(own, mark, 'shared-by-nobody')
  await fillMore(own, ids, shared)
  return ids
}

type Row = { table: string; row: Record<string, unknown>; text: string }

/** Every row there is, whole. */
async function rowsIn(ctx: Harness): Promise<Row[]> {
  const tables = [...new Set([...Object.keys(await everything(ctx)), 'deletions', 'file_deletes'])]
  return Object.entries(await rowsOfAll(ctx, tables)).flatMap(([table, rows]) =>
    (rows as Row['row'][]).map((row) => ({ table, row, text: `${table} ${JSON.stringify(row)}` })),
  )
}

/** All that is A's: the rows of his workspaces and of his account, what hangs off them, his files. */
async function thingsOfA(): Promise<string[]> {
  const rows = (await rowsIn(beside.ctx)).filter(({ table, row, text }) => {
    // A row says whose it is, or is his whose thing it names.
    const whose = table === 'users' ? row.id : row.workspace_id
    return whose ? idsOfA.has(String(whose)) : text.match(UUID)?.some((id) => idsOfA.has(id))
  })
  const files = [...stored.kept]
    .filter(([key]) => key.match(UUID)?.some((id) => idsOfA.has(id)))
    .map(([key, { body }]) => `${key} ${createHash('sha256').update(body).digest('hex')}`)
  return [...rows.map(({ text }) => text), ...files].sort()
}

/** The files of `beside`. */
const stored = memoryStore()
let beside: World
let alone: World
/** Every id there was when there was only A, and all that was his before the first question. */
let idsOfA: Set<string>
let before: string[]
let wire: ReturnType<typeof onTheWire>
/** The workspace or the account that each id of `beside` is of. */
const ownerOf = new Map<string, string>()
/** Every id that somebody asked about, by who it was. */
const named = new Map<Asker, Set<string>>(NAMES.map((name) => [name, new Set()]))
/** Answers that had a word, an id or a picture of a place that the question was not for. */
const told: string[] = []

/** Notes whose each new id is. The first to have one owns it: another can only have named it. */
async function learnOwners(): Promise<void> {
  const rows = (await rowsIn(beside.ctx)).filter(
    ({ table }) => !['sessions', 'workspace_members'].includes(table),
  )
  const own = (text: string, owner: string) => {
    for (const id of text.match(UUID) ?? []) if (!ownerOf.has(id)) ownerOf.set(id, owner)
  }
  for (const { table, row } of rows) {
    if (table === 'users' || table === 'workspaces') own(String(row.id), String(row.id))
  }
  for (const { row, text } of rows) if (row.workspace_id) own(text, String(row.workspace_id))
  for (const { table, row, text } of rows) {
    if (row.workspace_id || table === 'users') continue
    const parent = text.match(UUID)?.find((id) => ownerOf.has(id))
    if (parent) own(text, ownerOf.get(parent)!)
  }
}

beforeAll(async () => {
  // Both must do the same at each step, so nothing is swept in between.
  vi.useFakeTimers({ toFake: ['setInterval'] })
  const [besideAt, bare] = await Promise.all([instance(stored), instance(memoryStore())])
  const { ctx } = besideAt
  const a = await personOf(
    besideAt,
    'a',
    'private',
    () => (own, mark) => full(own, mark, NAMES.map(sharedOf)),
  )
  await ok(a.ctx, 'PATCH', '/auth/me', { username: A_NAME, givenName: A_NAME })
  const myPhoto = await setPhoto(a.ctx, '/me/avatar', A_NAME)
  for (const where of WHERE) a[where].ids.myPhoto = myPhoto
  beside = { ...besideAt, a, askers: {} as never }
  idsOfA = new Set((await rowsIn(ctx)).flatMap(({ text }) => text.match(UUID) ?? []))
  before = await thingsOfA()

  // What is of the account is the same in both places.
  const { user, myPhoto: noPhoto, myPhotoUndo } = idsOfNothing('')
  const nothing = (where: Where) => ({
    id: NEVER,
    ids: {
      ...idsOfNothing(`${wordOf('a', where)} ${COMMON}`),
      user,
      myPhoto: noPhoto,
      myPhotoUndo,
    },
    by: NEVER,
  })
  const [near, far] = await Promise.all([askersIn(besideAt, true), askersIn(bare, false)])
  beside.askers = near
  alone = {
    ...bare,
    a: { private: nothing('private'), 'own team': nothing('own team') },
    askers: far,
  }
  await Promise.all([joinMates(ctx, near), joinMates(bare.ctx, far)])
  for (const name of ['d', 'e'] as const) {
    await addMember(ctx, a['own team'].id, near[name].ctx)
    await removeMember(ctx, a['own team'].id, near[name].ctx)
  }
  expect(await thingsOfA()).toEqual(before)
  // A row that should not be there, as a wrong repair would leave it, opens nothing.
  for (const { ctx: asker } of Object.values(near)) await addMember(ctx, a.private.id, asker)
  before = await thingsOfA()
  await learnOwners()
  wire = onTheWire([a, ...Object.values(near)].flatMap((p) => WHERE.map((where) => p[where].id)))
  // Very many requests, one after the other: several times longer beside other files on a busy Mac.
}, 300_000)
afterAll(async () => {
  wire?.stop()
  await Promise.all([beside?.ctx.stop(), alone?.ctx.stop()])
  vi.useRealTimers()
})

/** Signed in again: a round of questions ends with signing out. */
async function signedIn(name: Asker): Promise<void> {
  for (const world of [beside, alone]) {
    const person = world.askers[name]
    const res = await person.ctx.app.inject({
      method: 'POST',
      url: '/api/v1/auth/login',
      headers: { 'x-ctws-client': 'web' },
      payload: { email: person.email, password: PASSWORD },
    })
    expect(res.statusCode, res.body).toBe(200)
    const cookie = String(res.headers['set-cookie']).split(';')[0]!
    person.ctx = { ...person.ctx, cookie, authed: { ...person.ctx.authed, cookie } }
  }
}

async function send(who: Harness, name: Name, { params, query, body }: Ask) {
  const e = ENDPOINTS[name]
  const url = `/api/v1${href(e, params, query)}`
  const type = Buffer.isBuffer(body) ? { 'content-type': 'application/octet-stream' } : {}
  const res = await who.app.inject({
    method: e.method,
    url,
    headers: { ...who.authed, ...type },
    ...(body === undefined ? {} : { payload: body as object }),
  })
  return { res, sent: `${url} ${JSON.stringify(body ?? null)}` }
}
type Answer = Awaited<ReturnType<typeof send>>['res']
const isPicture = (res: Answer) => String(res.headers['content-type']).startsWith('image/')

/**
 * The reasons of a connection put in order, by all that they say but the ids: the server answers
 * them in none. Each must still be there.
 */
const inOrder = (key: string, value: unknown) =>
  key === 'reasons' && Array.isArray(value)
    ? value
        .map((one) => [JSON.stringify(one).replace(UUID, ''), one] as const)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([, one]) => one)
    : value

/**
 * An answer as it is compared: whole, with its status and headers, but for what two instances
 * never have in common: a session's token, and what follows the real clock. An id that is asked
 * about is named by what it is the id of, and every other by its place in the order in which they
 * come.
 */
function scrub(res: Answer, whose: Record<string, Places>) {
  const names = new Map<string, string>()
  let others = 0
  for (const [who, places] of Object.entries(whose)) {
    for (const where of WHERE) {
      for (const [kind, id] of Object.entries(places[where].ids)) {
        names.set(id, `<${who} ${where} ${kind}>`)
      }
    }
  }
  const {
    date: _date,
    'x-ratelimit-reset': _reset,
    'x-ratelimit-remaining': _remaining,
    ...headers
  } = res.headers
  const body = isPicture(res) ? res.rawPayload.toString('base64') : res.body && res.json()
  const text = JSON.stringify({ status: res.statusCode, headers, body }, inOrder)
    .replace(/ctws_session=[\w-]{43}/g, 'ctws_session=<token>')
    .replace(UUID, (id) => {
      if (!names.has(id)) names.set(id, `<${(others += 1)}>`)
      return names.get(id)!
    })
    // One that an excerpt ends in the middle of.
    .replace(/(ctws:\/\/\w+\/)[0-9a-f-]+/g, '$1<cut>')
  return JSON.parse(text) as { status: number; headers: object; body: unknown }
}

/** What an answer has that is not of `places`, and that the asker never named. */
function strangeIn(res: Answer, asker: Asker, places: readonly Place[]): string[] {
  const person = beside.askers[asker]
  const mine = [person.user, ...places.flatMap(({ id, by }) => [id, by])]
  if (isPicture(res)) {
    const keys = [...stored.kept].filter(([, { body }]) => body.equals(res.rawPayload))
    const isMine = keys.some(([key]) => mine.some((id) => key.includes(id)))
    return keys.length === 0 || isMine ? [] : keys.map(([key]) => key)
  }
  const raw = `${JSON.stringify(res.headers)} ${res.body}`
  const words = ['a', ...NAMES].flatMap((name) =>
    WHERE.filter((where) => name !== asker || !places.includes(person[where])).map((where) =>
      wordOf(name, where),
    ),
  )
  const ids = new Set(raw.match(UUID))
  return [
    ...words.filter((word) => raw.includes(word)),
    ...[...ids].filter((id) => {
      const owner = ownerOf.get(id)
      return owner && !mine.includes(owner) && !named.get(asker)!.has(id)
    }),
  ]
}

/** As whom a question is sent: with which header, in this world. */
type As = (world: World, person: Person) => Harness

/** How many questions there were, which is the time of the next. */
let asks = 0

/** The same question in both worlds, each with its own ids, and the answers made comparable. */
async function both(
  name: Name,
  asker: Asker,
  as: As,
  pick: (world: World, person: Person) => Ask,
  isRefused = false,
) {
  const ask = async (world: World) => {
    const person = world.askers[asker]
    const { res, sent } = await send(as(world, person), name, pick(world, person))
    const mate = MATES[asker]
    const whose = { ...(mate && { mate: world.askers[mate] }), theirs: world.a, mine: person }
    return { res, sent, answer: scrub(res, whose) }
  }
  asks += 1
  for (const { clock } of [beside, alone]) clock.set(20_000 + asks)
  const [near, far] = await Promise.all([ask(beside), ask(alone)])
  for (const id of near.sent.match(UUID) ?? []) named.get(asker)!.add(id)
  const person = beside.askers[asker]
  const place = person[isForAccount(name) ? 'private' : person.asked]
  const isOfAny = ACCOUNT_WIDE.includes(name)
  const places = isRefused ? [] : isOfAny ? WHERE.map((where) => person[where]) : [place]
  const strange = strangeIn(near.res, asker, places)
  const question = `${asker}: ${name} ${near.sent}\n${near.res.body.slice(0, 500)}`
  if (strange.length > 0) told.push(`${strange.join()} in ${question}`)
  return { question, beside: near.answer, alone: far.answer }
}

/** What is refused about one's own things, by the endpoint and the number of the ask. */
const REFUSED: Record<string, number> = {
  // He is no admin.
  'admin.listUsers 0': 403,
  'admin.getUser 0': 403,
  'admin.createUser 0': 403,
  'admin.updateUser 0': 403,
  // What is there was not deleted; the note that was is the last ask.
  'tombstones.get 0': 404,
  'tombstones.get 1': 404,
  'tombstones.get 2': 404,
  'tombstones.get 3': 404,
  'tombstones.get 4': 404,
  'tombstones.get 5': 404,
  'tombstones.get 6': 404,
  'tombstones.get 7': 404,
  // A server of a test fetches nothing from outside.
  'outside.picture 0': 404,
  // A wrong password, an address that the question before took, and a token of someone's photo.
  'auth.login 0': 401,
  'auth.register 0': 409,
  'photos.restoreMine 1': 409,
  // Done by a question before: the account, and a name, are the same whatever it is about.
  'photos.restoreMine 0': 409,
  'photos.removeMine 0': 404,
  'noteFolders.create 0': 409,
  // Done by the ask before, or by the delete of the series: where `theirs` is one's own, the two
  // asks of a pair are the same.
  'connections.disconnect 1': 409,
  'unlinked.link 1': 409,
  'unlinked.unlink 1': 409,
  'meetings.takeBack 1': 404,
  'meetings.continueAs 1': 404,
  'meetings.continueAs 2': 404,
  'meetings.cancel 0': 404,
  'people.restorePhoto 1': 409,
  'people.removeAlias 1': 404,
  'people.removeChannel 1': 404,
  'people.removeRole 1': 404,
  'notes.itemTask 1': 409,
  // A stage in use, one that goes into itself, and an organisation that does.
  'projects.putStages 0': 409,
  'projects.putStages 2': 422,
  'organisations.merge 0': 400,
  'organisations.merge 1': 400,
}

/** What an answer about one's own things says, where two worlds could be wrong in the same way. */
const SAYS: Record<string, (where: Where) => object> = {
  // Its project is gone, and the inbox that it goes to is his own.
  'deletions.restore 1': (where) => ({
    type: 'task',
    in: { type: 'project', id: `<mine ${where} inbox>` },
    elsewhere: { why: 'gone', lost: 'project' },
  }),
}

/** The reads that tell an asker nothing of his own: an admin's, numbers, days, cities, pictures. */
const IMPERSONAL: readonly Name[] = [
  'admin.getUser',
  'admin.listUsers',
  'auth.registration',
  'calendar.days',
  'cities.search',
  'connections.pair',
  'files.get',
  'outside.picture',
  'people.birthdayPreview',
  'photos.get',
  'review.counts',
  'tasks.reviewWeeks',
]

/** Whether the endpoint does not answer for a team at all. */
const isClosedIn = (where: Where, name: Name) =>
  where === 'own team' && !isForAccount(name) && !ENDPOINTS[name].space

/** The reads that had something of his own to say to an asker. */
const spoke = new Set<string>()

/** That an answer about one's own things is the one it should be, and not any refusal. */
function checkOwn(
  name: Name,
  n: number,
  asker: Asker,
  { beside: answer, question }: Awaited<ReturnType<typeof both>>,
) {
  if (isClosedIn(ASKERS[asker], name)) {
    expect(answer, question).toMatchObject({ status: 403, body: { type: PRIVATE_ONLY } })
    return
  }
  const status = answer.status < 300 ? 200 : answer.status
  expect(status, question).toBe(REFUSED[`${name} ${n}`] ?? 200)
  const says = SAYS[`${name} ${n}`]
  if (says) expect(answer.body, question).toMatchObject(says(ASKERS[asker]))
  // The inbox is no thing to connect, which both worlds could get wrong in the same way too.
  if (name === 'links.candidates' && question.includes('connected=without')) {
    expect(JSON.stringify(answer.body), question).not.toContain(' inbox>')
  }
  // An id that has a name here, or the word in each of his texts.
  if (status === 200 && /<|zzmine/.test(JSON.stringify(answer.body))) spoke.add(`${asker} ${name}`)
}

/**
 * Asks everything of one endpoint in both worlds, and compares each answer: about the things of A
 * in `places`, about the private ones of who is in his team, about what is the asker's in his other
 * place, and about what is his in this one.
 */
async function compare(
  name: Name,
  asker: Asker,
  places: readonly Where[],
  as: As,
  { isClosed = false, isFirst = false } = {},
) {
  const { asked } = beside.askers[asker]
  const own = (_: World, person: Person) => person[asked].ids
  const elsewhere = (_: World, person: Person) => person[otherThan(asked)].ids
  const ofA = places.map((where) => (world: World) => world.a[where].ids)
  const mate = MATES[asker]
  const ofMate = mate ? [(world: World) => world.askers[mate].private.ids] : []
  for (const about of [...ofA, ...ofMate, elsewhere, own]) {
    const asks = (world: World, person: Person) =>
      ASKS[name](about(world, person), own(world, person))
    for (let n = 0; n < asks(alone, alone.askers[asker]).length; n += 1) {
      const isElsewhere = about === elsewhere && ACCOUNT_WIDE.includes(name) && n === 0
      const isRefused = isClosed && !isForAccount(name)
      const answers = await both(name, asker, as, (...of) => asks(...of)[n]!, isRefused)
      if (isElsewhere) {
        expect([answers.beside.status, answers.alone.status], answers.question).toEqual([200, 404])
        continue
      }
      expect(answers.beside, answers.question).toEqual(answers.alone)
      // One that breaks in both worlds is as equal, and says nothing.
      expect(answers.beside.status, answers.question).toBeLessThan(500)
      if (isRefused) {
        const refused = { status: 403, body: { type: NOT_A_MEMBER } }
        expect(answers.beside, answers.question).toMatchObject(refused)
      } else if (about === own && isFirst) {
        checkOwn(name, n, asker, answers)
      }
    }
  }
}

describe('the questions', () => {
  it('are taken by the endpoints they are for', () => {
    const fits = (schema: z.ZodType | undefined, sent: unknown) =>
      schema ? schema.safeParse(sent ?? {}).success : sent === undefined || Buffer.isBuffer(sent)
    const [theirs, mine] = [idsOfNothing('theirs'), idsOfNothing('mine')]
    const refused = (Object.keys(ASKS) as Name[]).flatMap((name) => {
      const { params, query, body } = ENDPOINTS[name]
      return ASKS[name](theirs, mine)
        .filter((a) => !(fits(params, a.params) && fits(query, a.query) && fits(body, a.body)))
        .map((a) => `${name} ${JSON.stringify(a)}`)
    })
    expect(refused).toEqual([])
  })
})

describe.each([
  ['B', 'b'],
  ['C, in a team with E,', 'c'],
  ['D, removed from the team of A,', 'd'],
  ['E, removed from the team of A and in one with C,', 'e'],
] as const)('%s', (_, asker) => {
  const asked = ASKERS[asker]

  describe(`in the ${asked}`, () => {
    beforeAll(() => signedIn(asker))

    it.each(STEPS)('%s answers as if nothing else existed%s', async (name, again) => {
      await compare(
        name,
        asker,
        WHERE,
        (_world, person) =>
          asked === 'private' ? person.ctx : inTeam(person.ctx, person[asked].id),
        { isFirst: again === '' },
      )
    })
  })

  // Everything about this is of the account, so one who asks in his team would say the same.
  if (asked !== 'private') return

  describe('on a page of A', () => {
    beforeAll(async () => {
      await learnOwners()
      await signedIn(asker)
    })

    it.each(STEPS.filter(([, again]) => again === ''))(
      '%s is closed, or is for the account',
      async (name) => {
        for (const where of WHERE) {
          const as: As = (world, { ctx }) =>
            world === beside || !isForAccount(name) ? inTeam(ctx, world.a[where].id) : ctx
          await compare(name, asker, [where], as, { isClosed: true })
        }
      },
    )
  })
})

/**
 * The only questions that A's things change the answer to, as [endpoint, beside A, alone, what is
 * asked]. An id is one in the whole instance and so is an account's name, and a create that names
 * one of another is refused, or for an item of a person's list given another id. No id can be
 * guessed; that an address or a username has an account is told to anyone who registers.
 */
const TAKEN: [Name, number, number, (of: { theirs: Ids; mine: Ids }) => Ask][] = [
  ['projects.create', 404, 201, ({ theirs }) => ({ body: { id: theirs.project, name: 'New' } })],
  [
    'tasks.create',
    404,
    201,
    ({ theirs, mine }) => ({ body: { id: theirs.task, projectId: mine.project, title: 'New' } }),
  ],
  [
    'meetings.create',
    404,
    201,
    ({ theirs }) => ({
      body: {
        id: theirs.meeting,
        title: 'New',
        startsLocal: HELD,
        timeZone: 'UTC',
        durationMinutes: 30,
      },
    }),
  ],
  ['people.create', 404, 201, ({ theirs }) => ({ body: { id: theirs.person, name: 'New' } })],
  [
    'communication.create',
    404,
    201,
    ({ theirs, mine }) => ({
      body: {
        id: theirs.communication,
        direction: 'sent',
        channel: 'call',
        parties: [{ type: 'person', id: mine.person }],
      },
    }),
  ],
  [
    'communication.reply',
    404,
    201,
    ({ theirs, mine }) => ({
      params: { id: mine.communication },
      body: { id: theirs.communication, body: 'New' },
    }),
  ],
  ['notes.create', 409, 201, ({ theirs }) => ({ body: { id: theirs.note, body: 'New' } })],
  [
    'notes.putDay',
    409,
    200,
    ({ theirs }) => ({ params: { day: '2026-12-26' }, body: { id: theirs.note, body: 'New' } }),
  ],
  [
    'organisations.create',
    404,
    201,
    ({ theirs }) => ({ body: { id: theirs.organisation, name: 'New' } }),
  ],
  [
    'reading.create',
    404,
    201,
    ({ theirs }) => ({ body: { id: theirs.reading, kind: 'book', title: 'New' } }),
  ],
  [
    'people.addRole',
    201,
    201,
    ({ theirs, mine }) => ({
      params: { id: mine.person },
      body: { id: theirs.role, organisationId: mine.organisation },
    }),
  ],
  [
    'people.addChannel',
    201,
    201,
    ({ theirs, mine }) => ({
      params: { id: mine.person },
      body: { id: theirs.channel, kind: 'email', value: 'new@example.com' },
    }),
  ],
  [
    'people.addAlias',
    201,
    201,
    ({ theirs, mine }) => ({
      params: { id: mine.person },
      body: { id: theirs.alias, name: 'New' },
    }),
  ],
  [
    'connections.undo',
    409,
    204,
    ({ theirs, mine }) => ({
      body: {
        steps: [
          {
            do: 'link',
            relationId: theirs.relation,
            from: { type: 'task', id: mine.task },
            to: { type: 'person', id: mine.person },
            note: null,
            createdAt: NOW.toISOString(),
          },
        ],
      },
    }),
  ],
  [
    'auth.register',
    409,
    201,
    () => ({
      body: { email: 'a@example.com', password: PASSWORD, timezone: 'UTC' },
    }),
  ],
  ['auth.updateMe', 409, 200, () => ({ body: { username: A_NAME } })],
]

// What follows looks at all the questions above, so it says something only when the whole file runs.
describe('afterwards', () => {
  it('each asker had something of his own in each read that is open to him', () => {
    const silent = NAMES.slice(0, 4).flatMap((asker) =>
      (Object.keys(ASKS) as Name[])
        .filter((name) => ENDPOINTS[name].method === 'GET' && !isClosedIn(ASKERS[asker], name))
        .filter((name) => !IMPERSONAL.includes(name) && !spoke.has(`${asker} ${name}`))
        .map((name) => `${asker} ${name}`),
    )
    expect(silent).toEqual([])
  })

  it('only a name that is taken is answered in another way', async () => {
    await signedIn('f')
    const found = []
    for (const [name, , , pick] of TAKEN) {
      // The one before made a thing of the id that never was.
      alone.a.private.ids = idsOfNothing(wordOf('a', 'private'))
      const answers = await both(
        name,
        'f',
        (_world, { ctx }) => ctx,
        ({ a }, f) => pick({ theirs: a.private.ids, mine: f.private.ids }),
      )
      expect(answers.beside, answers.question).not.toEqual(answers.alone)
      found.push([name, answers.beside.status, answers.alone.status])
    }
    expect(found).toEqual(TAKEN.map(([name, near, far]) => [name, near, far]))
  })

  it('all that is A’s is as it was, and there is no more of it', async () => {
    expect(await thingsOfA()).toEqual(before)
  })

  it('no answer had anything of another place', () => {
    expect(told).toEqual([])
  })

  it('no statement named two workspaces', async () => {
    expect(wire.two()).toEqual([])
    // And one that does is heard.
    const { b } = beside.askers
    await beside.ctx.db.execute(sql`select ${b.private.id}, ${b['own team'].id}`)
    expect(wire.two()).toEqual(['select $1, $2'])
  })
})
