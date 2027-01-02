import { randomUUID } from 'node:crypto'
import fastifyCookie from '@fastify/cookie'
import {
  api,
  endpoint,
  href,
  TEAM_REFUSALS,
  WORKSPACE_HEADER,
  type Endpoint,
  type UserId,
  type WorkspaceId,
} from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import Fastify, { type FastifyInstance } from 'fastify'
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { z } from 'zod'
import { handleError } from '../../src/platform/http/errors'
import { on, serve } from '../../src/platform/http/serve'
import { authenticated } from '../../src/shell/auth'
import { workspaceMembers, workspaces } from '../../src/shell/auth/tables'
import {
  ASKS,
  CANCELLED,
  ENDPOINTS as BY_NAME,
  FIRST,
  idsOfNothing,
  type Ask,
  type Ids,
  itemOf,
  LATER,
  type Name,
  sentenceOf,
  SERIES_FIRST,
} from '../helpers/asks'
import { createMeeting, createProject, createTask } from '../helpers/builders'
import { ok, remove, send } from '../helpers/deletions'
import { appWithUser, type Harness, secondUser } from '../helpers/harness'
import { addMember, inTeam, makeTeam, removeMember } from '../helpers/teams'

/** A workspace that there is not. */
const NEVER = '00000000-0000-7000-8000-000000000000' as WorkspaceId
const { notAMember: NOT_A_MEMBER, privateOnly: PRIVATE_ONLY } = TEAM_REFUSALS

/** The owner of the team, and someone who is not in it. */
let a: Harness
let b: Harness
let T: WorkspaceId

beforeAll(async () => {
  a = await appWithUser('a@example.com', { env: { teams: true } })
  b = await secondUser(a, 'b@example.com')
  await ok(a, 'POST', '/projects', { name: 'Mine', color: 'blue' })
  // The team is older than both accounts.
  T = await makeTeam(a, a)
})
afterAll(async () => {
  await a?.stop()
})

const answer = async (who: Harness, url: string) => {
  const res = await send(who, 'GET', url)
  return { status: res.statusCode, headers: { ...res.headers, date: null }, body: res.json() }
}
const refusal = async (who: Harness, method: Endpoint['method'], url: string, payload?: object) => {
  const res = await send(who, method, url, payload)
  return { status: res.statusCode, type: res.json().type }
}
const idOf = async (who: Harness) => (await ok<{ id: UserId }>(who, 'GET', '/auth/me')).id
/** As the accounts of a test are registered. */
const signIn = (email: string) => ({ email, password: 'correct horse battery' })
const notAMember = { status: 403, type: NOT_A_MEMBER }

/** An app with these routes for signed-in accounts, which are those of the whole app. */
async function appWith(routes: (scope: FastifyInstance) => void) {
  const app = Fastify()
  app.setValidatorCompiler(validatorCompiler)
  app.setSerializerCompiler(serializerCompiler)
  app.setErrorHandler(handleError)
  app.decorate('db', a.db)
  app.decorate('env', a.env)
  app.decorate('clock', a.app.clock)
  await app.register(fastifyCookie)
  await app.register(
    async (scope) => {
      authenticated(scope)
      routes(scope)
    },
    { prefix: '/api/v1' },
  )
  await app.ready()
  return app
}

describe('the workspace of a request', () => {
  it('without a header is the private one, also when the team is older', async () => {
    const { projects } = await ok<{ projects: { name: string }[] }>(a, 'GET', '/projects')
    expect(projects.map((p) => p.name)).toEqual(['Inbox', 'Mine'])
  })

  it('may be the private one by name', async () => {
    const { workspaceId } = await ok<{ workspaceId: WorkspaceId }>(a, 'GET', '/auth/me')
    const named = inTeam(a, workspaceId)
    expect(await ok(named, 'GET', '/projects')).toEqual(await ok(a, 'GET', '/projects'))
  })

  it('is refused when it is a team that he is not in, as one that never was', async () => {
    const refused = await answer(inTeam(b, T), '/projects')
    expect(refused).toMatchObject({ status: 403, body: { type: NOT_A_MEMBER } })
    expect(refused).toEqual(await answer(inTeam(b, NEVER), '/projects'))
  })

  it('is refused when it is the private one of someone else', async () => {
    const { workspaceId } = await ok<{ workspaceId: WorkspaceId }>(a, 'GET', '/auth/me')
    expect(await refusal(inTeam(b, workspaceId), 'GET', '/projects')).toEqual(notAMember)
  })

  it('is never the private one of someone else, also when a row says he is a member', async () => {
    const c = await secondUser(a, 'stray@example.com')
    const own = await ok(c, 'GET', '/auth/me')
    const { workspaceId } = await ok<{ workspaceId: WorkspaceId }>(a, 'GET', '/auth/me')
    await ok(a, 'POST', '/people', { name: 'Lena' })
    // Older than his account, so that the first of his private workspaces would be this one.
    await addMember(a, workspaceId, c)
    expect(await refusal(inTeam(c, workspaceId), 'GET', '/people')).toEqual(notAMember)
    expect(await ok(c, 'GET', '/auth/me')).toMatchObject({ workspaceId: own.workspaceId })
    const signedIn = await ok(c, 'POST', '/auth/login', signIn('stray@example.com'))
    expect(signedIn.workspaceId).toBe(own.workspaceId)
    expect((await ok(c, 'GET', '/people')).people).toEqual([])
  })

  it.each(['', 'marsh-lane', `${NEVER}, ${NEVER}`])(
    'is refused when it is no id: "%s"',
    async (v) => {
      expect(await refusal(inTeam(a, v as WorkspaceId), 'GET', '/projects')).toEqual(notAMember)
    },
  )

  it('is refused before the input is read', async () => {
    const wrong = { unexpected: true }
    expect(await refusal(a, 'POST', '/projects', wrong)).toMatchObject({ status: 400 })
    expect(await refusal(inTeam(b, T), 'POST', '/projects', wrong)).toEqual(notAMember)
  })

  it('needs a session first', async () => {
    const nobody = inTeam({ ...a, authed: { 'x-ctws-client': 'web' } }, T)
    expect(await refusal(nobody, 'GET', '/projects')).toEqual({
      status: 401,
      type: 'urn:ctws:problem:session-required',
    })
  })

  it('is refused as not signed in when the account has no private one', async () => {
    const c = await secondUser(a, 'none@example.com')
    await a.db.delete(workspaceMembers).where(eq(workspaceMembers.userId, await idOf(c)))
    expect(await refusal(c, 'GET', '/projects')).toEqual({
      status: 401,
      type: 'urn:ctws:problem:session-required',
    })
    expect(await refusal(c, 'POST', '/auth/login', signIn('none@example.com'))).toEqual({
      status: 401,
      type: 'urn:ctws:problem:invalid-credentials',
    })
  })

  it('is always the same private one, should there be more', async () => {
    const c = await secondUser(a, 'more@example.com')
    const userId = await idOf(c)
    const joinedAt = new Date('2026-01-01T09:00:00Z')
    const [high, low] = ['f', '1'].map(
      (digit) => `${digit}0000000-0000-7000-8000-000000000000` as WorkspaceId,
    ) as [WorkspaceId, WorkspaceId]
    for (const workspaceId of [high, low]) {
      await a.db.insert(workspaces).values({ id: workspaceId, movedAt: joinedAt })
      await a.db.insert(workspaceMembers).values({ workspaceId, userId, role: 'owner', joinedAt })
    }
    const read = await ok(c, 'GET', '/auth/me')
    const signedIn = await ok(c, 'POST', '/auth/login', signIn('more@example.com'))
    expect([read.workspaceId, signedIn.workspaceId]).toEqual([low, low])
  })

  it('is the same account on a team page', async () => {
    const me = async (who: Harness) => {
      const { now: _now, ...rest } = await ok(who, 'GET', '/auth/me')
      return rest
    }
    const own = await me(a)
    expect(own.workspaceId).not.toBe(T)
    expect(await me(inTeam(a, T))).toEqual(own)
    expect(await me(inTeam(a, NEVER))).toEqual(own)
  })
})

describe('an endpoint in a team', () => {
  const view = (name: string, space?: 'any' | 'account') =>
    endpoint({
      method: 'GET',
      path: '/things',
      summary: name,
      query: z.object({ view: z.literal(name) }),
      ok: 200,
      response: z.object({ workspaceId: z.string(), homeId: z.string(), teamRole: z.string() }),
      ...(space ? { space } : {}),
    })

  const appOf = (...views: Endpoint[]) =>
    appWith((scope) =>
      serve(
        scope,
        views.map((v) => on(v, async (req) => req.user as never)),
      ),
    )

  it('is refused by the view: one of a path is open and another not', async () => {
    const app = await appOf(view('open', 'any'), view('closed'))
    const get = (who: Harness, name: string) =>
      app.inject({ url: `/api/v1/things?view=${name}`, headers: who.authed })
    const [open, closed] = [await get(inTeam(a, T), 'open'), await get(inTeam(a, T), 'closed')]
    expect([open.statusCode, closed.statusCode]).toEqual([200, 403])
    expect(closed.json()).toMatchObject({ type: PRIVATE_ONLY })
    const { homeId } = (await get(a, 'closed')).json()
    expect(open.json()).toEqual({ workspaceId: T, homeId, teamRole: 'owner' })
    await app.close()
  })

  it('says what the person is in the team', async () => {
    const app = await appOf(view('open', 'any'))
    const d = await secondUser(a, 'd@example.com')
    await addMember(a, T, d)
    const get = async (who: Harness) =>
      (await app.inject({ url: '/api/v1/things?view=open', headers: who.authed })).json()
    expect([await get(d), await get(inTeam(d, T))]).toMatchObject([
      { teamRole: 'owner' },
      { workspaceId: T, teamRole: 'member' },
    ])
    await app.close()
  })

  it('stops at the next request after he was removed', async () => {
    const app = await appOf(view('open', 'any'))
    const c = await secondUser(a, 'c@example.com')
    await addMember(a, T, c)
    const get = () => app.inject({ url: '/api/v1/things?view=open', headers: inTeam(c, T).authed })
    const before = await get()
    await removeMember(a, T, c)
    const after = await get()
    expect([before.statusCode, after.statusCode]).toEqual([200, 403])
    expect(after.json()).toMatchObject({ type: NOT_A_MEMBER })
    await app.close()
  })

  it('says what its answer is of beside what the route says itself', async () => {
    const named = on(view('open', 'any'), async (req, reply) => {
      reply.header('vary', 'accept')
      return req.user as never
    })
    const app = await appWith((scope) => serve(scope, [named]))
    const res = await app.inject({ url: '/api/v1/things?view=open', headers: a.authed })
    expect(res.headers.vary).toBe(`accept, ${WORKSPACE_HEADER}`)
    await app.close()
  })

  it('is for the account with all the views of its path, or with none', async () => {
    await expect(appOf(view('mine', 'account'), view('open', 'any'))).rejects.toThrow(
      'GET /things: views of one path are for the account all or none',
    )
  })
})

describe('a route of the signed-in scope', () => {
  it('goes through the table of endpoints, or the app does not start', async () => {
    const started = appWith((scope) => scope.get('/raw', async () => 'anything')).then(
      () => 'started',
      (error: Error) => error.message,
    )
    expect(await started).toBe('GET /api/v1/raw: not registered by serve')
  })
})

describe('the endpoints that answer for a team', () => {
  const OPEN = [
    'projects.list',
    'projects.get',
    'projects.create',
    'projects.update',
    'projects.putStages',
    'projects.remove',
    'projects.lines',
    'projects.setLine',
    'links.candidates',
    'relations.of',
    'relations.get',
    'relations.create',
    'relations.update',
    'relations.remove',
    'connections.of',
    'connections.pair',
    'connections.connect',
    'connections.disconnect',
    'connections.undo',
    'unlinked.of',
    'unlinked.link',
    'unlinked.unlink',
    'unlinked.dismiss',
    'tombstones.get',
    'deletions.list',
    'deletions.restore',
    'deletions.remove',
    'deletions.empty',
    'resources.of',
    'resources.pinned',
    'resources.create',
    'resources.update',
    'resources.remove',
    'resources.refreshPreview',
    'timeline.of',
    'search.everything',
    'tasks.board',
    'tasks.all',
    'tasks.calendar',
    'tasks.today',
    'tasks.ready',
    'tasks.movement',
    'tasks.search',
    'tasks.create',
    'tasks.get',
    'tasks.update',
    'tasks.remove',
    'tasks.dependencies',
    'tasks.addDependency',
    'tasks.removeDependency',
    'meetings.all',
    'meetings.list',
    'meetings.calendar',
    'meetings.series',
    'meetings.occurrences',
    'meetings.occurrence',
    'meetings.create',
    'meetings.update',
    'meetings.updateOccurrence',
    'meetings.continueAs',
    'meetings.lost',
    'meetings.rejoin',
    'meetings.takeBack',
    'meetings.cancel',
    'meetings.cancelOccurrence',
    'meetings.restoreOccurrence',
    'meetings.cancelFrom',
    'notes.list',
    'notes.get',
    'notes.create',
    'notes.update',
    'notes.remove',
    'notes.earlier',
    'notes.tickItem',
    'notes.itemTask',
    'noteFolders.list',
    'noteFolders.create',
    'noteFolders.update',
    'noteFolders.remove',
    'reminders.list',
    'reminders.due',
    'reminders.calendar',
    'reminders.of',
    'reminders.set',
    'reminders.dismiss',
    'reminders.restore',
  ]

  it('are these', () => {
    const names = (Object.keys(BY_NAME) as Name[]).filter((name) => BY_NAME[name].space === 'any')
    expect(names.sort()).toEqual([...OPEN].sort())
  })

  it('and for nothing but a team are these', () => {
    const names = (Object.keys(BY_NAME) as Name[]).filter((name) => BY_NAME[name].space === 'team')
    expect(names.sort()).toEqual([
      'tasks.seen',
      'teams.invitations',
      'teams.invite',
      'teams.leave',
      'teams.members',
      'teams.remove',
      'teams.removeMember',
      'teams.update',
      'teams.withdraw',
    ])
  })

  it('and for its owner alone are these', () => {
    const names = (Object.keys(BY_NAME) as Name[]).filter((name) => BY_NAME[name].owner)
    expect(names.sort()).toEqual([
      'deletions.empty',
      'deletions.remove',
      'teams.invitations',
      'teams.invite',
      'teams.remove',
      'teams.removeMember',
      'teams.update',
      'teams.withdraw',
    ])
  })

  /**
   * What the team of `own` can hold, so that every open write has something of its own, and what to
   * ask where the questions for everybody are about things that only a person has.
   */
  async function fillTeam(
    own: Harness,
    person: string,
  ): Promise<{ ids: Ids; more: Partial<Record<Name, Ask[]>> }> {
    const mark = 'ours'
    const post = (url: string, body: object) => ok<{ id: string }>(own, 'POST', url, body)
    const notes = `${sentenceOf(mark)}\n\n- [ ] ${itemOf(mark)}\n- [ ] other ${itemOf(mark)}`
    const project = await createProject(own, `${mark} project`)
    const { stages } = await ok(own, 'PUT', `/projects/${project}/stages`, {
      stages: [{ name: `${mark} stage` }],
    })
    const task = await createTask(own, project, 'Task', undefined, { stageId: stages[0].id })
    const blocker = await createTask(own, project, 'Blocker')
    const weekly = { projectId: project, startsLocal: FIRST, rrule: 'FREQ=WEEKLY;BYDAY=MO' }
    const { meetingId: meeting } = await createMeeting(own, { title: 'Weekly', ...weekly })
    await ok(own, 'DELETE', `/meetings/${meeting}/occurrences/${CANCELLED}`)
    const { change } = await ok(own, 'PATCH', `/meetings/${meeting}`, { durationMinutes: 45 })
    const { meetingId: series } = await createMeeting(own, {
      ...weekly,
      title: 'Series',
      startsLocal: SERIES_FIRST,
      rrule: 'FREQ=WEEKLY;BYDAY=TU',
    })
    const { meetingId: laterPart } = await ok(own, 'POST', `/meetings/${series}/successors`, {
      from: LATER,
      title: 'Later',
    })
    const folder = (await post('/notes/folders', { name: 'Folder' })).id
    const note = (await post('/notes', { title: 'Note', body: notes, folderId: folder })).id
    const from = { type: 'task', id: blocker }
    const relation = (await post('/relations', { from, to: { type: 'note', id: note } })).id
    const owner = { type: 'project', id: project }
    const link = (name: string) => post('/resources', { owner, url: `https://example.com/${name}` })
    const resource = (await link('a')).id
    const otherResource = (await link('b')).id
    const deleted = async () => remove(own, `/notes/${(await post('/notes', { body: 'Gone' })).id}`)
    const [deletion, otherDeletion] = [await deleted(), await deleted()]
    const ids = {
      ...idsOfNothing(mark),
      // The person's own, whom the team does not have.
      person,
      ...{ project, stage: stages[0].id, task, blocker, meeting, change, series, laterPart },
      ...{ folder, note, relation, resource, otherResource, deletion, otherDeletion },
    }
    const other = (await post('/relations', { from, to: { type: 'task', id: task } })).id
    const excerpt = sentenceOf(mark)
    const start = excerpt.indexOf(`${mark} project`)
    const end = start + `${mark} project`.length
    const source = { type: 'note', id: note }
    const place = [{ params: owner, body: { source, excerpt, start, end } }]
    const more = {
      'connections.disconnect': [{ body: { from: source, to: { type: 'task', id: task } } }],
      'unlinked.link': place,
      'unlinked.unlink': place,
      'unlinked.dismiss': place,
      'relations.create': [
        { body: { from: { type: 'task', id: task }, to: { type: 'meeting', id: meeting } } },
      ],
      // The app has the clock of the day it runs, and a reminder is for a day to come.
      'reminders.set': [
        { params: { type: 'task', id: task }, body: { onDay: '2999-12-31', why: 'Why' } },
      ],
      'relations.update': [{ params: { id: other }, body: { note: 'Changed' } }],
      'relations.remove': [{ params: { id: other } }],
    }
    return { ids, more }
  }

  /**
   * The tables that a team may have rows in: any other is of a kind that it does not have. The
   * files are the pictures on the cards of its web links.
   */
  const OF_A_TEAM = [
    'deletions',
    'events',
    'file_deletes',
    'files',
    'meeting_members',
    'meetings',
    'member_reminders',
    'note_folders',
    'notes',
    'project_lines',
    'project_stages',
    'projects',
    'relations',
    'resources',
    'task_dependencies',
    'tasks',
    'tombstones',
    'unlinked_dismissed',
    'workspace_members',
  ]

  /** What the team has of the other tables, of day notes, and of connections to those kinds. */
  async function closedIn(team: WorkspaceId): Promise<string[]> {
    const { rows: tables } = await a.db.execute<{ name: string }>(sql`
      select table_name as name from information_schema.columns
      where table_schema = 'public' and column_name = 'workspace_id' order by 1`)
    const found: string[] = []
    for (const { name } of tables) {
      if (OF_A_TEAM.includes(name)) continue
      const { rows } = await a.db.execute(
        sql`select 1 from ${sql.identifier(name)} where workspace_id = ${team} limit 1`,
      )
      if (rows.length > 0) found.push(name)
    }
    const { rows: days } = await a.db.execute(
      sql`select 1 from notes where workspace_id = ${team} and day is not null`,
    )
    // A mention is kept as its text says it, also of a thing that the team does not have.
    const { rows: ends } = await a.db.execute(sql`
      select 1 from relations where workspace_id = ${team} and origin <> 'mention'
      and not (array[from_type::text, to_type::text] <@ array['task', 'project', 'meeting', 'note'])`)
    return [...found, ...days.map(() => 'a day note'), ...ends.map(() => 'a connection')]
  }

  it('write nothing of a kind that a team does not have', async () => {
    const team = await makeTeam(a, a, 'Full')
    const { id: person } = await ok<{ id: string }>(a, 'POST', '/people', { name: 'ours Person' })
    const own = inTeam(a, team)
    const { ids, more } = await fillTeam(own, person)
    const writes = (Object.keys(ASKS) as Name[]).filter(
      (name) => BY_NAME[name].space === 'any' && BY_NAME[name].method !== 'GET',
    )
    const isDelete = (name: Name) => BY_NAME[name].method === 'DELETE'
    const refused: string[] = []
    const ask = async (names: Name[]) => {
      for (const name of names) {
        const e = BY_NAME[name]
        const answers: string[] = []
        for (const { params, query, body } of [...ASKS[name](ids, ids), ...(more[name] ?? [])]) {
          const res = await send(own, e.method, href(e, params, query), body as object)
          answers.push(`${res.statusCode} ${res.body}`)
        }
        if (!answers.some((said) => said.startsWith('2'))) refused.push(`${name} ${answers.join()}`)
      }
    }
    // Looked at before the deletes too, which take what hangs off a thing with it.
    await ask(writes.filter((name) => !isDelete(name)))
    expect(await closedIn(team)).toEqual([])
    await ask(writes.filter(isDelete).reverse())
    expect(await closedIn(team)).toEqual([])
    // Each did write, or this would say nothing.
    expect(refused).toEqual([])
  })
})

describe('the table of endpoints', () => {
  const WITHOUT_SESSION: Endpoint[] = [
    api.auth.registration,
    api.auth.register,
    api.auth.login,
    api.auth.logout,
    api.auth.resetLook,
    api.auth.reset,
    api.invitations.look,
  ]
  const ENDPOINTS = Object.values(api)
    .flatMap((group) => Object.values(group) as Endpoint[])
    .filter((e) => !WITHOUT_SESSION.includes(e))

  /** What each answers to a request that no schema of a body takes. */
  const typesOf = async (who: Harness, endpoints: Endpoint[]) => {
    const found: Record<string, string> = {}
    for (const e of endpoints) {
      const url = e.path.replace(/:\w+/g, randomUUID())
      const res = await send(who, e.method, url, e.method === 'GET' ? undefined : { no: 'such' })
      const problem = res.statusCode >= 400 ? res.json() : {}
      found[`${e.method} ${e.path}`] = problem.type ?? String(res.statusCode)
    }
    return found
  }

  it('checks the membership at every endpoint that is not for the account', async () => {
    const types = await typesOf(
      inTeam(a, NEVER),
      ENDPOINTS.filter((e) => e.space !== 'account'),
    )
    const passed = Object.entries(types).filter(([, type]) => type !== NOT_A_MEMBER)
    expect(passed).toEqual([])
  })

  it('refuses a member of the team at every endpoint that does not say it is for one', async () => {
    const member = await secondUser(a, 'member@example.com')
    await addMember(a, T, member)
    const open: string[] = []
    const nothing = idsOfNothing('nothing')
    for (const name of Object.keys(ASKS) as Name[]) {
      const e = BY_NAME[name]
      if (e.space || WITHOUT_SESSION.includes(e)) continue
      const { params, query, body } = ASKS[name](nothing, nothing)[0]!
      // Refused before a picture is read, so none is sent.
      const sent = Buffer.isBuffer(body) ? undefined : (body as object)
      const res = await send(inTeam(member, T), e.method, href(e, params, query), sent)
      if (res.statusCode !== 403 || res.json().type !== PRIVATE_ONLY) {
        open.push(`${e.method} ${e.path} ${res.statusCode} ${res.body}`)
      }
    }
    expect(open).toEqual([])
  })

  it('says that an answer is of one workspace, whatever the answer', async () => {
    // Two pages ask at one address, and a cache must not give one the answer of the other.
    const nobody = { ...a, authed: { 'x-ctws-client': 'web' } }
    const noClient = { ...a, authed: { cookie: a.cookie } }
    const wrong: string[] = []
    const nothing = idsOfNothing('nothing')
    for (const name of Object.keys(ASKS) as Name[]) {
      const e = BY_NAME[name]
      if (WITHOUT_SESSION.includes(e)) continue
      const { params, query } = ASKS[name](nothing, nothing)[0]!
      const body = e.method === 'GET' ? undefined : { no: 'such' }
      for (const who of [a, inTeam(a, T), inTeam(a, NEVER), nobody, noClient]) {
        const res = await send(who, e.method, href(e, params, query), body)
        const isSaid = res.headers.vary === WORKSPACE_HEADER
        if (isSaid === (e.space === 'account')) wrong.push(`${name} ${res.statusCode}`)
      }
    }
    expect(wrong).toEqual([])
  })

  it('refuses a HEAD as it does the GET', async () => {
    const head = async (who: Harness) =>
      (await a.app.inject({ method: 'HEAD', url: '/api/v1/reading', headers: who.authed }))
        .statusCode
    expect([await head(a), await head(inTeam(a, T)), await head(inTeam(a, NEVER))]).toEqual([
      200, 403, 403,
    ])
  })

  it('answers for the account on any page', async () => {
    const types = await typesOf(
      inTeam(b, NEVER),
      ENDPOINTS.filter((e) => e.space === 'account'),
    )
    expect(Object.keys(types)).toContain('GET /cities')
    expect(Object.values(types)).not.toContain(NOT_A_MEMBER)
  })
})
