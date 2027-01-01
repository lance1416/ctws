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
import { fill, filledTeam, memoryStore, setPhoto } from '../helpers/worlds'

/**
 * Nobody sees anything of another person or of a team they are not in. Two instances stand at one
 * instant: in `alone` there are B, C and their teams; in `beside` there is the same, and A with a
 * team, full of things. The same requests go to both, and every answer must be equal: a title, a
 * count, a total, an order or a status that A changed is a difference, whichever it is.
 */

const NOW = new Date(`${TODAY}T10:00:00Z`)
/** In every text of A. The word of B is there too, so that a search of B's would find A's things. */
const SECRET = 'zzsecret'
const OWN = 'zzmine'
const HIS = `${SECRET} ${OWN}`
const NEVER = '00000000-0000-7000-8000-000000000000' as WorkspaceId
const NOT_A_MEMBER = 'urn:ctws:problem:not-a-member'
const UUID = /[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/g

/** Reads first, then writes, and deletes from the last kind to the first: a project goes last. */
const NAMES = ((): Name[] => {
  const all = Object.keys(ASKS) as Name[]
  const by = (...methods: string[]) => all.filter((n) => methods.includes(ENDPOINTS[n].method))
  const ordered = [...by('GET'), ...by('POST', 'PUT', 'PATCH'), ...by('DELETE').reverse()]
  return [...ordered.filter((n) => n !== 'auth.logout'), 'auth.logout']
})()

const WHERE = ['private', 'own team'] as const
type Where = (typeof WHERE)[number]
type Places = Record<Where, { id: WorkspaceId; ids: Ids }>
type Person = { ctx: Harness; email: string } & Places
/** What one instance has: who is in it, and A's places or, in `alone`, ids that never were. */
type World = { ctx: Harness; b: Person; c: Person; d: Person; a: Places }

async function personOf(ctx: Harness, email: string, mark: string, zone: string): Promise<Person> {
  const own = await secondUser(ctx, email, zone)
  const { workspaceId } = await ok<{ workspaceId: WorkspaceId }>(own, 'GET', '/auth/me')
  const ids = await fill(own, mark)
  return {
    ctx: own,
    email,
    private: { id: workspaceId, ids },
    'own team': await filledTeam(ctx, ids, mark),
  }
}

/** The account that runs the instance, so that nobody here is its admin. */
const instance = () =>
  appWithUser('host@example.com', {
    clock: () => NOW,
    storage: memoryStore(),
    env: { authRateLimitMax: 10_000, authCeiling: 10_000 },
  })

const others = async (ctx: Harness) => ({
  b: await personOf(ctx, 'b@example.com', OWN, 'Europe/London'),
  c: await personOf(ctx, 'c@example.com', OWN, 'Europe/London'),
  // Only for the last questions, whose answers differ.
  d: await personOf(ctx, 'd@example.com', OWN, 'Europe/London'),
})

/** Every row there is, whole, as texts. */
async function rowsIn(ctx: Harness): Promise<string[]> {
  const tables = [...Object.keys(await everything(ctx)), 'deletions']
  return Object.entries(await rowsOfAll(ctx, tables)).flatMap(([table, rows]) =>
    rows.map((row) => `${table} ${JSON.stringify(row)}`),
  )
}

let beside: World & { a: Person }
let alone: World
/** The rows that were there when there was only A. */
let rowsOfA: string[]
/** The ids in them that nobody asks about. One that is asked about has a name when compared. */
let hidden: Set<string>
let wire: ReturnType<typeof onTheWire>
/** The endpoints that did for B what he asked of his own things. */
const answered = new Set<Name>()
/** Answers that had the word of A or a hidden id. */
const told: string[] = []

beforeAll(async () => {
  // Both must do the same at each step, so nothing is swept in between.
  vi.useFakeTimers({ toFake: ['setInterval'] })
  const [full, bare] = await Promise.all([instance(), instance()])
  // Another zone than the others', for a day that is read in the wrong one.
  const a = await personOf(full, 'a@example.com', HIS, 'Pacific/Auckland')
  await ok(a.ctx, 'PATCH', '/auth/me', { username: SECRET, givenName: SECRET })
  a.private.ids.myPhoto = await setPhoto(a.ctx, '/me/avatar')
  rowsOfA = await rowsIn(full)
  const askedAbout = WHERE.flatMap((where) => Object.values(a[where].ids))
  hidden = new Set(
    rowsOfA
      .join()
      .match(UUID)
      ?.filter((id) => !askedAbout.includes(id)),
  )
  const nothing = () => ({ id: NEVER, ids: idsOfNothing(HIS) })
  beside = { ctx: full, a, ...(await others(full)) }
  alone = { ctx: bare, a: { private: nothing(), 'own team': nothing() }, ...(await others(bare)) }
  // C was in the team of A, and is not any more.
  await addMember(full, a['own team'].id, beside.c.ctx)
  await removeMember(full, a['own team'].id, beside.c.ctx)
  const { b, c, d } = beside
  wire = onTheWire([a, b, c, d].flatMap((p) => [p.private.id, p['own team'].id]))
})
afterAll(async () => {
  wire?.stop()
  await Promise.all([beside?.ctx.stop(), alone?.ctx.stop()])
  vi.useRealTimers()
})

/** Signed in again: a round of questions ends with signing out. */
async function signedIn(person: Person): Promise<void> {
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

/**
 * An answer as it is compared: whole, with its status and headers, but for what two instances
 * never have in common: a session's token, and what follows the real clock. An id that is asked about is named by what it is the id of, and every
 * other by its place in the order in which they come.
 */
function scrub(res: Awaited<ReturnType<typeof send>>['res'], whose: Record<string, Places>) {
  const names = new Map<string, string>()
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
  const isPicture = String(headers['content-type']).startsWith('image/')
  const body = isPicture ? res.rawPayload.toString('base64') : res.body && res.json()
  const text = JSON.stringify({ status: res.statusCode, headers, body })
    .replace(/ctws_session=[\w-]{43}/g, 'ctws_session=<token>')
    .replace(UUID, (id) => {
      if (!names.has(id)) names.set(id, `<${names.size}>`)
      return names.get(id)!
    })
  return JSON.parse(text) as { status: number; headers: object; body: unknown }
}

/** As whom a question is sent: with which header, in this world. */
type As = (world: World, person: Person) => Harness

/** The same question in both worlds, each with its own ids, and the answers made comparable. */
async function both(
  name: Name,
  who: 'b' | 'c' | 'd',
  as: As,
  pick: (world: World, person: Person) => Ask,
) {
  const ask = async (world: World) => {
    const person = world[who]
    const { res, sent } = await send(as(world, person), name, pick(world, person))
    return { res, sent, answer: scrub(res, { theirs: world.a, mine: person }) }
  }
  const [near, far] = await Promise.all([ask(beside), ask(alone)])
  const raw = `${JSON.stringify(near.res.headers)} ${near.res.rawPayload.toString()}`
  if (raw.includes(SECRET) || raw.match(UUID)?.some((id) => hidden.has(id))) {
    told.push(`${name} ${near.sent} ${raw}`)
  }
  return {
    question: `${near.sent}\n${near.res.body.slice(0, 500)}`,
    beside: near.answer,
    alone: far.answer,
  }
}

/** Asks everything of one endpoint in both worlds, and compares each answer. */
async function compare(name: Name, who: 'b' | 'c', where: Where, as: As, isClosed = false) {
  const ofA = WHERE.map((place) => (world: World) => world.a[place].ids)
  const own = (_world: World, person: Person) => person[where].ids
  for (const about of [...ofA, own]) {
    const asks = (world: World, person: Person) =>
      ASKS[name](about(world, person), own(world, person))
    for (let n = 0; n < asks(alone, alone[who]).length; n += 1) {
      const answers = await both(name, who, as, (...of) => asks(...of)[n]!)
      expect(answers.beside, answers.question).toEqual(answers.alone)
      // One that breaks in both worlds is as equal, and says nothing.
      expect(answers.beside.status, answers.question).toBeLessThan(500)
      if (about === own && answers.beside.status < 400) answered.add(name)
      if (isClosed) {
        const refused = { status: 403, body: { type: NOT_A_MEMBER } }
        expect(answers.beside, answers.question).toMatchObject(refused)
      }
    }
  }
}

describe('the questions', () => {
  it('are taken by the endpoints they are for', () => {
    const fits = (schema: z.ZodType | undefined, sent: unknown) =>
      schema ? schema.safeParse(sent ?? {}).success : sent === undefined || Buffer.isBuffer(sent)
    const [theirs, mine] = [idsOfNothing(HIS), idsOfNothing(OWN)]
    const refused = NAMES.flatMap((name) => {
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
  ['C, removed from the team of A,', 'c'],
] as const)('%s', (_, who) => {
  const signIn = async () => {
    await signedIn(beside[who])
    await signedIn(alone[who])
  }

  describe('on a page of A', () => {
    beforeAll(signIn)

    it.each(NAMES)('%s is closed, or is for the account', async (name) => {
      // An endpoint for the account does not read which workspace the page shows.
      const closed = !name.startsWith('auth.') && ENDPOINTS[name].space !== 'account'
      for (const where of WHERE) {
        const as: As = (world, { ctx }) =>
          world === beside || closed ? inTeam(ctx, world.a[where].id) : ctx
        await compare(name, who, where, as, closed)
      }
    })
  })

  describe.each(WHERE)('in the %s', (where) => {
    beforeAll(signIn)

    it.each(NAMES)('%s answers as if A did not exist', async (name) => {
      await compare(name, who, where, (_world, person) =>
        where === 'private' ? person.ctx : inTeam(person.ctx, person[where].id),
      )
    })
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
  ['auth.updateMe', 409, 200, () => ({ body: { username: SECRET } })],
]

describe('afterwards', () => {
  it('B had of each endpoint what he asked about his own things', () => {
    expect(NAMES.filter((name) => !answered.has(name)).sort()).toEqual([
      // He is no admin.
      'admin.createUser',
      'admin.getUser',
      'admin.listUsers',
      'admin.updateUser',
      // Asked with a wrong password.
      'auth.login',
      // None goes into itself.
      'organisations.merge',
      // Off already, by the question before.
      'photos.removeMine',
    ])
  })

  it('only a name that is taken is answered in another way', async () => {
    await signedIn(beside.d)
    await signedIn(alone.d)
    const found = []
    for (const [name, , , pick] of TAKEN) {
      // The one before made a thing of the id that never was.
      alone.a.private.ids = idsOfNothing(HIS)
      const answers = await both(
        name,
        'd',
        (_world, { ctx }) => ctx,
        ({ a }, d) => pick({ theirs: a.private.ids, mine: d.private.ids }),
      )
      expect(answers.beside, answers.question).not.toEqual(answers.alone)
      found.push([name, answers.beside.status, answers.alone.status])
    }
    expect(found).toEqual(TAKEN.map(([name, near, far]) => [name, near, far]))
  })

  it('nothing of A was changed', async () => {
    const now = new Set(await rowsIn(beside.ctx))
    expect(rowsOfA.filter((row) => !now.has(row))).toEqual([])
  })

  it('no answer had the word of A, or an id of A’s that nobody asked about', () => {
    expect(told).toEqual([])
  })

  it('no statement named two workspaces', async () => {
    expect(wire.two()).toEqual([])
    // And one that does is heard.
    await beside.ctx.db.execute(sql`select ${beside.b.private.id}, ${beside.b['own team'].id}`)
    expect(wire.two()).toEqual(['select $1, $2'])
  })
})
