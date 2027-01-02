import { createHash } from 'node:crypto'
import { href, TEAM_REFUSALS, type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import {
  type Ask,
  ASKS,
  ENDPOINTS,
  type Ids,
  idsOfNothing,
  type Name,
  PASSWORD,
  TODAY,
} from './asks'
import { ok, rowsOfAll, send as request } from './deletions'
import { appWithUser, type Harness, secondUser } from './harness'
import { everything } from './snapshot'
import { addMember, inTeam, removeMember } from './teams'
import { onTheWire } from './wire'
import {
  accountPhoto,
  fill,
  filledTeam,
  fillMore,
  memoryStore,
  reportMigration,
  setPhoto,
} from './worlds'

/**
 * Nobody sees anything of another person, of a team they are not in, or of their own other place.
 * Two instances run by one clock. In `alone` each asker has things only in the one place that
 * he asks in. In `beside` he has more of them in his other place too, and there is A, with a team,
 * full of things. The same requests go to both, and every answer must be equal: a title, a count,
 * a total, an order or a status that the rest changed is a difference, whichever it is. Two of the
 * askers are in the team of each other, in both instances, and have private things only in `beside`.
 *
 * Each asker has a file of his own, so that they run at the same time. In its instances there are
 * only he, who is in his team, and A, and it looks by itself at all that the questions left.
 */

export const NOW = new Date(`${TODAY}T10:00:00Z`)
/** In every text of everybody, so that a search of one's own things would find all the others. */
const COMMON = 'zzmine'
export const A_NAME = 'zzaprivate'
export const NEVER = '00000000-0000-7000-8000-000000000000' as WorkspaceId
export const NOT_A_MEMBER = TEAM_REFUSALS.notAMember
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g

/**
 * Reads first, then writes, the reads again for what the writes left, and deletes from the last
 * kind to the first: a project goes last. Then he leaves his team, deletes it, and signs out.
 */
const STEPS = (() => {
  const all = Object.keys(ASKS) as Name[]
  const last: Name[] = ['teams.leave', 'teams.remove', 'auth.logout']
  const by = (...methods: string[]) =>
    all.filter((n) => methods.includes(ENDPOINTS[n].method) && !last.includes(n))
  const step = (again: string) => (name: Name) => [name, again] as const
  return [
    ...[...by('GET'), ...by('POST', 'PUT', 'PATCH')].map(step('')),
    ...by('GET').map(step(' after the writes')),
    ...[...by('DELETE').reverse(), ...last].map(step('')),
  ]
})()

export const WHERE = ['private', 'own team'] as const
export type Where = (typeof WHERE)[number]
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
  // Only for the names that are taken, whose answers differ.
  f: 'private',
  // He is in the team of A still, and it is deleted.
  g: 'private',
} as const satisfies Record<string, Where>
const TITLES = {
  b: 'B',
  c: 'C, in a team with E,',
  d: 'D, removed from the team of A,',
  e: 'E, who left the team of A and is in one with C,',
  g: 'G, in the team of A, which is deleted,',
}
type Asker = keyof typeof ASKERS
/** Who is in the team of whom: C owns both teams, and E is a member. */
const MATES: Partial<Record<Asker, Asker>> = { c: 'e', e: 'c' }
const NAMES = Object.keys(ASKERS) as Asker[]
/**
 * What one instance has: A's places or, in `alone`, ids that never were, and the people of this
 * file: who asks, and his mate.
 */
type World = { ctx: Harness; clock: Clock; a: Places; askers: Record<Asker, Person> }

export const wordOf = (name: string, where: Where) => `zz${name}${where.replace('own ', '')}`
export const sharedOf = (name: string) => `shared-${name}`
export const otherThan = (where: Where): Where => (where === 'private' ? 'own team' : 'private')
/** These show a picture on any page to whoever is in its workspace. */
const ACCOUNT_WIDE: readonly Name[] = ['files.get', 'photos.get']
/** The endpoints that do not read which workspace the page shows. */
export const isForAccount = (name: Name) =>
  name.startsWith('auth.') || name === 'invitations.look' || ENDPOINTS[name].space === 'account'

type Filling = (own: Harness, mark: string) => Promise<Ids>

/** An account with places filled so; one that is not has ids that never were. */
export async function personOf(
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
  // In both instances, as who is put in a team needs one and it is told of the account.
  await ok(own, 'PATCH', '/auth/me', { givenName: `Asker ${name.toUpperCase()}` })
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
  if (team) {
    const to = inTeam(own, team.id)
    // A task of their team is theirs, and another is nobody's.
    await ok(to, 'PATCH', `/tasks/${team.ids.task}`, { assigneeId: me.id })
    team.ids.invitation = (await ok<{ id: string }>(to, 'POST', '/teams/this/invitations')).id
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
export async function instance(store: ReturnType<typeof memoryStore>) {
  let at = 0
  const clock: Clock = { now: () => new Date(NOW.getTime() + at), set: (ms) => void (at = ms) }
  const ctx = await appWithUser('host@example.com', {
    clock: clock.now,
    storage: store.store,
    env: { authRateLimitMax: 10_000, authCeiling: 10_000, teams: true },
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
  names: readonly Asker[],
  hasMore: boolean,
): Promise<Record<Asker, Person>> {
  const out: Partial<Record<Asker, Person>> = {}
  for (const name of names) {
    const asked = ASKERS[name]
    out[name] = await personOf(at, name, asked, (where) => {
      if (where === asked) return (own, mark) => fill(own, mark, sharedOf(name))
      return hasMore ? (own, mark) => full(own, mark, [sharedOf(name)]) : null
    })
  }
  return out as Record<Asker, Person>
}

/** Puts C and E in both of their teams. */
async function joinMates(
  { ctx, clock }: Pick<World, 'ctx' | 'clock'>,
  { c, e }: World['askers'],
): Promise<void> {
  await addMember(ctx, c['own team'].id, e.ctx)
  const team = e['own team'].id
  // E's reminders go with the membership, and are to be there when E is in again.
  const { rows } = await ctx.db.execute(
    sql`select * from member_reminders where workspace_id = ${team}`,
  )
  await removeMember(ctx, team, e.ctx)
  await addMember(ctx, team, e.ctx)
  await ctx.db.execute(sql`
    insert into member_reminders
    select * from jsonb_populate_recordset(null::member_reminders, ${JSON.stringify(rows)}::jsonb)`)
  await addMember(ctx, team, c.ctx, 'owner')
  // After all that was made, and at the same time in both instances.
  clock.set(19_000)
  // Each has a task from the other in the team that he asks in.
  for (const [from, to] of [
    [c, e],
    [e, c],
  ] as const) {
    const { id, ids } = to['own team']
    await ok(inTeam(from.ctx, id), 'PATCH', `/tasks/${ids.task}`, { assigneeId: to.user })
  }
}

/** Lets him in by a link, as anybody gets into a team. */
async function joinByLink(owner: Harness, who: Harness): Promise<void> {
  const { token } = await ok<{ token: string }>(owner, 'POST', '/teams/this/invitations')
  await ok(who, 'POST', '/invitations/join', { token })
}

/** Whether the account's page names the team, its members are told, and A's own photo is shown. */
export async function seesTeamOfA({ ctx }: Person): Promise<[boolean, number, number]> {
  const team = owner['own team']
  const { teams } = await ok<{ teams: { id: string }[] }>(ctx, 'GET', '/auth/me')
  const photo = { params: { avatarId: team.ids.myPhoto } }
  return [
    teams.some(({ id }) => id === team.id),
    (await request(inTeam(ctx, team.id), 'GET', '/teams/this/members')).statusCode,
    (await send(ctx, 'photos.get', photo)).res.statusCode,
  ]
}
const SEEN = [true, 200, 200]
const NOT_SEEN = [false, 403, 404]

/** He joins the team of A, goes, joins again, and goes in the other way, unless he `stays`. */
async function comeAndGo(who: Person, first: 'leaves' | 'is removed', stays: boolean) {
  const team = inTeam(owner.ctx, owner['own team'].id)
  const go = {
    leaves: () => ok(inTeam(who.ctx, owner['own team'].id), 'POST', '/teams/this/leave'),
    'is removed': () => ok(team, 'DELETE', `/teams/this/members/${who.user}`),
  }
  const second = first === 'leaves' ? 'is removed' : 'leaves'
  for (const way of [first, second] as const) {
    await joinByLink(team, who.ctx)
    expect(await seesTeamOfA(who)).toEqual(SEEN)
    if (stays && way === second) return
    await go[way]()
    expect(await seesTeamOfA(who)).toEqual(NOT_SEEN)
  }
  // The removal ended every open link, and the questions are about one that is open.
  const made = await ok<{ id: string }>(team, 'POST', '/teams/this/invitations')
  owner['own team'].ids.invitation = made.id
}

/** All that there can be in one place. */
async function full(own: Harness, mark: string, shared: readonly string[]): Promise<Ids> {
  const ids = await fill(own, mark, 'shared-by-nobody')
  await fillMore(own, ids, shared)
  return ids
}

type Row = { table: string; row: Record<string, unknown>; text: string }

/** Every row there is, whole, but the admin's list of who did what, which is of no workspace. */
async function rowsIn(ctx: Harness): Promise<Row[]> {
  const { trace_lines: _, ...kept } = await everything(ctx)
  const tables = [...new Set([...Object.keys(kept), 'deletions', 'file_deletes'])]
  return Object.entries(await rowsOfAll(ctx, tables)).flatMap(([table, rows]) =>
    (rows as Row['row'][]).map((row) => ({ table, row, text: `${table} ${JSON.stringify(row)}` })),
  )
}

/** The rows of the workspaces and accounts among `ids`, and what hangs off a thing among them. */
async function rowsOf(ctx: Harness, ids: ReadonlySet<string>): Promise<string[]> {
  const rows = (await rowsIn(ctx)).filter(({ table, row, text }) => {
    // A row says whose it is, or is his whose thing it names.
    const whose = table === 'users' ? row.id : row.workspace_id
    return whose ? ids.has(String(whose)) : text.match(UUID)?.some((id) => ids.has(id))
  })
  return rows.map(({ text }) => text)
}

/** All that there is in one place, but for the accounts. */
export async function thingsIn(ctx: Harness, { id, ids: of, by }: Place): Promise<string[]> {
  const rows = (await rowsIn(ctx)).filter(({ row }) => row.workspace_id === id)
  const ids = new Set([id, ...rows.flatMap(({ text }) => text.match(UUID) ?? [])])
  for (const account of [by, of.user]) ids.delete(account)
  return rowsOf(ctx, ids)
}

/** All that is A's: the rows of his workspaces and of his account, what hangs off them, his files. */
export async function thingsOfA(): Promise<string[]> {
  const files = [...stored.kept]
    .filter(([key]) => key.match(UUID)?.some((id) => idsOfA.has(id)))
    .map(([key, { body }]) => `${key} ${createHash('sha256').update(body).digest('hex')}`)
  return [...(await rowsOf(beside.ctx, idsOfA)), ...files].sort()
}

/** The files of `beside`. */
const stored = memoryStore()
let beside: World
/** A, who owns the team that the others were in. */
export let owner: Person
/** And G, who is in it. */
export const member = () => beside.askers.g
/** All that was A's before his team was deleted. */
export let whileOpen: string[]
export let alone: World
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

/** Both instances, with these askers, before the questions of a file. */
async function makeWorlds(names: readonly Asker[]): Promise<void> {
  // Both must do the same at each step, so nothing is swept in between.
  vi.useFakeTimers({ toFake: ['setInterval'] })
  const [besideAt, bare] = await Promise.all([instance(stored), instance(memoryStore())])
  const { ctx } = besideAt
  const a = await personOf(
    besideAt,
    'a',
    'private',
    () => (own, mark) => full(own, mark, names.map(sharedOf)),
  )
  await ok(a.ctx, 'PATCH', '/auth/me', { username: A_NAME, givenName: A_NAME })
  const myPhoto = await setPhoto(a.ctx, '/me/avatar', A_NAME)
  for (const where of WHERE) a[where].ids.myPhoto = myPhoto
  beside = { ...besideAt, a, askers: {} as never }
  owner = a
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
  const [near, far] = await Promise.all([
    askersIn(besideAt, names, true),
    askersIn(bare, names, false),
  ])
  beside.askers = near
  alone = {
    ...bare,
    a: { private: nothing('private'), 'own team': nothing('own team') },
    askers: far,
  }
  if (near.c && near.e) await Promise.all([joinMates(besideAt, near), joinMates(bare, far)])
  if (near.d) await comeAndGo(near.d, 'leaves', false)
  if (near.e) await comeAndGo(near.e, 'is removed', false)
  if (near.g) await comeAndGo(near.g, 'leaves', true)
  else {
    // Who came and went leaves nothing but the links.
    const but = (things: string[]) => things.filter((one) => !one.startsWith('invitations '))
    expect(but(await thingsOfA())).toEqual(but(before))
  }
  // A row that should not be there, as a wrong repair would leave it, opens nothing.
  for (const { ctx: asker } of Object.values(near)) await addMember(ctx, a.private.id, asker)
  if (near.g) {
    whileOpen = await thingsOfA()
    const { name } = (
      await ok<{ teams: { id: string; name: string }[] }>(a.ctx, 'GET', '/auth/me')
    ).teams.find(({ id }) => id === a['own team'].id)!
    await ok(inTeam(a.ctx, a['own team'].id), 'POST', '/teams/this/remove', { name })
    expect(await seesTeamOfA(near.g)).toEqual(NOT_SEEN)
    // His photo is his own.
    expect(await seesTeamOfA(a)).toEqual([false, 403, 200])
  }
  before = await thingsOfA()
  await learnOwners()
  wire = onTheWire([a, ...Object.values(near)].flatMap((p) => WHERE.map((where) => p[where].id)))
}

/** The worlds of a file for one asker, and his mate when he has one. */
export function worldsFor(asker: Asker): void {
  const mate = MATES[asker]
  beforeAll(() => makeWorlds(NAMES.filter((name) => name === asker || name === mate)))
  afterAll(async () => {
    wire?.stop()
    await Promise.all([beside?.ctx.stop(), alone?.ctx.stop()])
    vi.useRealTimers()
  })
}

/** Signed in again: a round of questions ends with signing out. */
export async function signedIn(name: Asker): Promise<void> {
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

export async function send(who: Harness, name: Name, { params, query, body }: Ask) {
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
export function scrub(res: Answer, whose: Record<string, Places>) {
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
    .replace(/"token":"[\w-]{43}"/g, '"token":"<token>"')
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
  // In their team each sees who the other is.
  const mate = MATES[asker]
  if (mate && places.includes(person['own team'])) mine.push(beside.askers[mate].user)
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

/**
 * The account's own page names the teams it is in, whichever page asks, so what it says of them is
 * not the same in both worlds. They are looked at here, and taken out of the answer.
 */
function withoutTeams(res: Answer, world: World, asker: Asker): Answer {
  const mate = MATES[asker]
  const people = [asker, ...(mate ? [mate] : [])].map((name) => world.askers[name])
  const his = people.map((one) => one['own team'].id).filter((id) => id !== NEVER)
  const { teams, ...rest } = res.json() as { teams: { id: WorkspaceId }[] }
  expect(teams.map(({ id }) => id).sort(), asker).toEqual(his.sort())
  return saying(res, rest)
}

/** The same answer with another body. */
function saying(res: Answer, rest: object): Answer {
  const body = JSON.stringify(rest)
  return Object.create(res, {
    body: { value: body },
    json: { value: () => rest },
    headers: { value: { ...res.headers, 'content-length': String(Buffer.byteLength(body)) } },
  }) as Answer
}

/** A person's own day is of both his places; each row says which. */
const isOfHub = (name: Name) => name.startsWith('hub.')

/** What it says of his team is not the same in both worlds, and is taken out here. */
function withoutTeamRows(res: Answer, person: Person): Answer {
  const lists = res.json() as Record<string, { workspaceId: WorkspaceId }[] | number>
  const own = Object.entries(lists).map(([list, rows]) => [
    list,
    // A number is of his teams alone.
    typeof rows === 'number'
      ? null
      : rows.filter((row) => {
          expect([person.private.id, person['own team'].id]).toContain(row.workspaceId)
          return row.workspaceId === person.private.id
        }),
  ])
  return saying(res, Object.fromEntries(own) as object)
}

/** As whom a question is sent: with which header, in this world. */
type As = (world: World, person: Person) => Harness

/** How many questions there were, which is the time of the next. */
let asks = 0

/** The same question in both worlds, each with its own ids, and the answers made comparable. */
export async function both(
  name: Name,
  asker: Asker,
  as: As,
  pick: (world: World, person: Person) => Ask,
  isRefused = false,
) {
  const ask = async (world: World) => {
    const person = world.askers[asker]
    const { res: whole, sent } = await send(as(world, person), name, pick(world, person))
    const isMe = name === 'auth.me' || name === 'auth.updateMe'
    const isRead = whole.statusCode === 200
    const res =
      isMe && isRead
        ? withoutTeams(whole, world, asker)
        : isOfHub(name) && isRead
          ? withoutTeamRows(whole, person)
          : whole
    const mate = MATES[asker]
    const whose = { ...(mate && { mate: world.askers[mate] }), theirs: world.a, mine: person }
    // The rows of his team are looked at too, before they are out of it.
    return { res: isOfHub(name) ? whole : res, sent, answer: scrub(res, whose) }
  }
  asks += 1
  for (const { clock } of [beside, alone]) clock.set(20_000 + asks)
  const [near, far] = await Promise.all([ask(beside), ask(alone)])
  for (const id of near.sent.match(UUID) ?? []) named.get(asker)!.add(id)
  const person = beside.askers[asker]
  const place = person[isForAccount(name) ? 'private' : person.asked]
  const isOfAny = ACCOUNT_WIDE.includes(name) || isOfHub(name)
  const places = isRefused ? [] : isOfAny ? WHERE.map((where) => person[where]) : [place]
  const strange = strangeIn(near.res, asker, places)
  const question = `${asker}: ${name} ${near.sent}\n${near.res.body.slice(0, 500)}`
  if (strange.length > 0) told.push(`${strange.join()} in ${question}`)
  return { question, beside: near.answer, alone: far.answer }
}

/** A team's meeting takes its members and no people, and a private one the other way round. */
const NO_PEOPLE: Record<Where, number> = { private: 200, 'own team': 422 }
const NO_MEMBERS: Record<Where, number> = { private: 422, 'own team': 200 }

/** What is refused about one's own things, by the endpoint and the number of the ask. */
const REFUSED: Record<string, number | Record<Where, number>> = {
  // He is no admin.
  'admin.listUsers 0': 403,
  'admin.getUser 0': 403,
  'admin.createUser 0': 403,
  'admin.updateUser 0': 403,
  'admin.resetLink 0': 403,
  'admin.trace 0': 403,
  'admin.trace 1': 403,
  'admin.trace 2': 403,
  // Nor may he make a team, and the owner of one stays in it.
  'teams.create 0': 403,
  'teams.removeMember 0': 409,
  'teams.leave 0': 409,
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
  // A link that never was.
  'invitations.look 0': 404,
  'invitations.join 0': 404,
  'auth.resetLook 0': 404,
  'auth.reset 0': 404,
  'photos.restoreMine 1': 409,
  // Done by a question before: the account, and a name, are the same whatever it is about.
  'photos.restoreMine 0': 409,
  'photos.removeMine 0': 404,
  'noteFolders.create 0': 409,
  // Done by the ask before, or by the delete of the series: where `theirs` is one's own, the two
  // asks of a pair are the same.
  'connections.disconnect 1': 409,
  'connections.undo 1': 409,
  'unlinked.link 1': 409,
  'unlinked.unlink 1': 409,
  'meetings.takeBack 1': 404,
  'meetings.continueAs 1': 404,
  'meetings.continueAs 2': { private: 404, 'own team': 422 },
  'meetings.continueAs 3': { private: 422, 'own team': 404 },
  'meetings.create 2': NO_PEOPLE,
  'meetings.create 3': NO_MEMBERS,
  'meetings.update 2': NO_PEOPLE,
  'meetings.update 3': NO_MEMBERS,
  'meetings.update 4': { private: 409, 'own team': 200 },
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
  // No task has a person in a private workspace, not even its owner.
  'tasks.create 3': NO_MEMBERS,
  'tasks.update 6': NO_MEMBERS,
  'tasks.update 7': 409,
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
  'admin.trace',
  'auth.registration',
  'calendar.days',
  'cities.search',
  'connections.pair',
  'files.get',
  // It is of his teams only, and that is taken out of it.
  'hub.finished',
  'hub.review',
  'hub.weeks',
  'outside.picture',
  'people.birthdayPreview',
  'photos.get',
  'review.counts',
  'tasks.reviewWeeks',
]

/** Why the endpoint is closed to him whatever he asks it about; null when it is open. */
function closedTo(asker: Asker, name: Name): string | null {
  const { space, owner } = ENDPOINTS[name]
  const isMember = asker === 'e'
  if (isForAccount(name)) return null
  if (ASKERS[asker] === 'private') return space === 'team' ? TEAM_REFUSALS.teamOnly : null
  if (!space) return TEAM_REFUSALS.privateOnly
  // He left when it was asked about the things of the others.
  if (isMember && (name === 'teams.leave' || name === 'teams.remove')) return NOT_A_MEMBER
  if (isMember && owner) return TEAM_REFUSALS.ownerOnly
  return null
}

/** The reads that had something of his own to say to an asker. */
const spoke = new Set<string>()

/** That an answer about one's own things is the one it should be, and not any refusal. */
function checkOwn(
  name: Name,
  n: number,
  asker: Asker,
  { beside: answer, question }: Awaited<ReturnType<typeof both>>,
) {
  const closed = closedTo(asker, name)
  if (closed) {
    expect(answer, question).toMatchObject({ status: 403, body: { type: closed } })
    return
  }
  const status = answer.status < 300 ? 200 : answer.status
  const refused = REFUSED[`${name} ${n}`] ?? 200
  expect(status, question).toBe(typeof refused === 'number' ? refused : refused[ASKERS[asker]])
  const says = SAYS[`${name} ${n}`]
  if (says) expect(answer.body, question).toMatchObject(says(ASKERS[asker]))
  // The inbox is no thing to connect, which both worlds could get wrong in the same way too.
  if (name === 'links.candidates' && question.includes('connected=without')) {
    expect(JSON.stringify(answer.body), question).not.toContain(' inbox>')
  }
  // An id that has a name here, or the word in each of his texts.
  if (status === 200 && /<|zzmine/.test(JSON.stringify(answer.body))) spoke.add(name)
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

/** Everything that one person asks, and then what is left of it. */
export function theWall(asker: keyof typeof TITLES): void {
  worldsFor(asker)
  describe(TITLES[asker], () => {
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
    if (asked === 'private')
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

  describe('afterwards', () => {
    it('he had something of his own in each read that is open to him', () => {
      const silent = (Object.keys(ASKS) as Name[])
        .filter((name) => ENDPOINTS[name].method === 'GET' && !closedTo(asker, name))
        .filter((name) => !IMPERSONAL.includes(name) && !spoke.has(name))
      expect(silent).toEqual([])
    })
  })
  nothingWasTouched()
}

/** It looks at all the questions before it, so it says something only when the whole file runs. */
export function nothingWasTouched(): void {
  describe('after all the questions', () => {
    it('all that is A’s is as it was, and there is no more of it', async () => {
      expect(await thingsOfA()).toEqual(before)
    })

    it('no answer had anything of another place', () => {
      expect(told).toEqual([])
    })

    it('no statement named two workspaces', async () => {
      // But for the delete of a team by C, who owns one: its entry is in his own private place.
      const { c } = beside.askers
      const isEntry = ({ text, values: [, workspace, type, id] }: ReturnType<typeof wire.two>[0]) =>
        text.trim().startsWith('insert into "deletions"') &&
        workspace === c?.private.id &&
        type === 'team' &&
        id === c?.['own team'].id
      const [entries, others] = [wire.two().filter(isEntry), wire.two().filter((s) => !isEntry(s))]
      expect(others).toEqual([])
      expect(entries.length).toBeLessThanOrEqual(1)
      // And one that does is heard.
      const { a } = beside
      await beside.ctx.db.execute(sql`select ${a.private.id}, ${a['own team'].id}`)
      expect(wire.two().at(-1)?.text).toBe('select $1, $2')
    })
  })
}
