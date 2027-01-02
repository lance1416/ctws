import {
  type DeletedResponse,
  DELETION_REFUSALS,
  type DeletionId,
  TEAM_REFUSALS,
  type UserId,
  type WorkspaceId,
} from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { Query } from 'pg'
import sharp from 'sharp'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { buildApp } from '../../src/app'
import { hubSource } from '../../src/modules'
import type { Db, Tx } from '../../src/platform/db/client'
import { lockDeletions } from '../../src/platform/db/locks'
import { readPage } from '../../src/platform/outbound/page'
import { workspaces } from '../../src/shell/auth/tables'
import { sweepDeletions } from '../../src/shell/deletions'
import { sweepFiles } from '../../src/shell/files'
import { type Previewer, previewPending } from '../../src/shell/resources'
import { sweepTeams } from '../../src/shell/teams'
import { removeTeam } from '../../src/shell/teams/removal'
import { join } from '../../src/shell/teams/service'
import { createProject, createTask } from '../helpers/builders'
import { listed, ok, restore, send } from '../helpers/deletions'
import { appWithUser, expectBlockedWhile, type Harness, secondUser } from '../helpers/harness'
import { everything } from '../helpers/snapshot'
import { addMember, inTeam, makeTeam, wrongHomes } from '../helpers/teams'
import { fill, filledTeam, memoryStore, setPhoto } from '../helpers/worlds'

/** 23:00 on 28 December in the owner's zone: his 30 days end with his 27 January. */
const START = new Date('2026-12-28T10:00:00Z')
const LAST = '2027-01-27T10:59:59.999Z'
const LATER = new Date('2027-01-27T11:00:01Z')
const NEVER = '00000000-0000-7000-8000-000000000000' as WorkspaceId
const NAME = 'Marsh Lane'
const { notAMember, otherName } = TEAM_REFUSALS

let now: Date
let storage: ReturnType<typeof memoryStore>
/** The owner of the team, two members, and someone who is not in it. */
let a: Harness
let b: Harness
let c: Harness
let outsider: Harness
let team: WorkspaceId

beforeEach(async () => {
  now = START
  storage = memoryStore()
  a = await appWithUser('a@example.com', {
    clock: () => now,
    timezone: 'Pacific/Auckland',
    // Longer than a deleted team can wait.
    env: { teams: true, sessionTtlDays: 90 },
    storage: storage.store,
  })
  b = await secondUser(a, 'b@example.com', 'America/Vancouver')
  c = await secondUser(a, 'c@example.com')
  outsider = await secondUser(a, 'outsider@example.com')
  team = await makeTeam(a, a, NAME)
  for (const who of [b, c]) await addMember(a, team, who)
})
afterEach(async () => {
  try {
    expect(await wrongHomes(a)).toEqual([])
  } finally {
    await a.stop()
  }
})

const removal = (who: Harness, of = team, name = NAME) =>
  send(inTeam(who, of), 'POST', '/teams/this/remove', { name })
async function removed(of = team, name = NAME): Promise<DeletionId> {
  const res = await removal(a, of, name)
  expect(res.statusCode, res.body).toBe(200)
  return (res.json() as DeletedResponse).undo!.deletionId
}
const restoring = (who: Harness, id: DeletionId) => send(who, 'POST', `/deletions/${id}/restore`)
const typeOf = (res: Awaited<ReturnType<typeof send>>) => [
  res.statusCode,
  res.statusCode < 400 ? null : (res.json() as { type: string }).type,
]
const statusOf = async (who: Harness, url: string) => (await send(who, 'GET', url)).statusCode
const meOf = (who: Harness) =>
  ok<{ id: UserId; workspaceId: WorkspaceId; teams: { id: WorkspaceId }[] }>(who, 'GET', '/auth/me')
const closedUntil = async () => {
  const [row] = await a.db.select().from(workspaces).where(eq(workspaces.id, team))
  return row && (row.deletedUntil?.toISOString() ?? null)
}
/** As the server does each minute. */
async function sweep(at = now): Promise<void> {
  await sweepDeletions(a.db, at)
  await sweepTeams(a.db, at)
  await sweepFiles(a.db, storage.store, at)
}
const actorOf = async (who: Harness) => {
  const { id, workspaceId } = await meOf(who)
  return {
    workspaceId: team,
    isTeam: true,
    homeId: workspaceId,
    zone: 'Pacific/Auckland',
    by: id,
    now,
    from: { at: now, address: null, browser: null },
  }
}
/** Where a command takes a database, and the test holds its transaction. */
const within = (tx: Tx) => tx as unknown as Db

/** All but the lines on who did what: a restore adds one. */
async function things() {
  const { trace_lines: _, ...rest } = await everything(a)
  return rest
}

/** A file that the team has, as a person of it with a photo would. */
async function fileOf(workspace: WorkspaceId, id: string): Promise<string> {
  const key = `avatars/${workspace}/${id}.webp`
  await storage.store.put(key, Buffer.from('a picture'), 'image/webp')
  await a.db.execute(sql`
    insert into files (id, workspace_id, key, created_at)
    values (${id}, ${workspace}, ${key}, now())`)
  return key
}
const FILE = '01a1a42a-0000-7000-8000-000000000042'

/**
 * The tables with a row that has this text in it, but for the admin's list of who did what: a team
 * that is gone stays in it, by its id alone, for as long as any line does.
 */
async function tablesWith(text: string): Promise<string[]> {
  const { rows } = await a.db.execute(sql`
    select tablename as name from pg_tables where schemaname = 'public'
      and tablename <> 'trace_lines' order by 1`)
  const found = []
  for (const { name } of rows as { name: string }[]) {
    const { rows: some } = await a.db.execute(
      sql`select 1 from ${sql.identifier(name)} t where t::text like ${`%${text}%`} limit 1`,
    )
    if (some.length > 0) found.push(name)
  }
  return found
}

describe('a deleted team', () => {
  it('is closed for each member at once', async () => {
    await fileOf(team, FILE)
    const photo = await setPhoto(inTeam(a, team), '/me/avatar', 'a')
    const seen = async () =>
      Promise.all(
        [a, b].flatMap((who) => [
          statusOf(inTeam(who, team), '/projects'),
          statusOf(who, `/files/${FILE}`),
        ]),
      )
    expect(await seen()).toEqual([200, 200, 200, 200])
    expect(await statusOf(b, `/avatars/${photo}`)).toBe(200)

    await removed()
    expect(await seen()).toEqual([403, 404, 403, 404])
    expect(await statusOf(b, `/avatars/${photo}`)).toBe(404)
    // His own is his own.
    expect(await statusOf(a, `/avatars/${photo}`)).toBe(200)
    for (const who of [a, b, c]) {
      expect((await meOf(who)).teams).toEqual([])
      expect(await statusOf(who, '/projects')).toBe(200)
    }
  })

  it('answers as one that never was', async () => {
    await removed()
    for (const who of [a, b]) {
      for (const [method, url, body] of [
        ['GET', '/projects'],
        ['GET', '/teams/this/members'],
        ['GET', '/deletions'],
        ['PATCH', '/teams/this', { name: 'Other' }],
        ['POST', '/teams/this/remove', { name: NAME }],
        ['POST', '/teams/this/leave'],
      ] as const) {
        const [gone, none] = [
          await send(inTeam(who, team), method, url, body),
          await send(inTeam(who, NEVER), method, url, body),
        ]
        expect(typeOf(gone), url).toEqual([403, notAMember])
        expect(gone.json(), url).toEqual(none.json())
      }
    }
  })

  it('is in the private list of its owner, and of nobody else', async () => {
    const id = await removed()
    const { deletions, all, kinds } = await listed(a)
    expect([all, kinds]).toEqual([1, [{ type: 'team', count: 1 }]])
    expect(deletions).toEqual([
      {
        id,
        type: 'team',
        objectId: team,
        title: NAME,
        in: null,
        meeting: null,
        message: null,
        square: null,
        color: 'teal',
        tasks: 0,
        people: 3,
        by: null,
        deletedAt: START.toISOString(),
        until: LAST,
        daysLeft: 30,
      },
    ])
    expect(await closedUntil()).toBe(LAST)
    for (const who of [b, outsider]) expect((await listed(who)).all).toBe(0)
  })

  it('comes back whole, with each member and each open invitation', async () => {
    const project = await createProject(inTeam(a, team), 'Viewings')
    await createTask(inTeam(b, team), project, 'Bring the keys')
    await a.db.execute(sql`
      insert into invitations (id, workspace_id, token_hash, created_at, expires_at)
      values (${FILE}, ${team}, 'x', ${START}, ${new Date('2027-01-04T10:00:00Z')})`)
    const before = await things()
    const id = await removed()
    expect(await things()).not.toEqual(before)

    expect(await restore(a, id)).toMatchObject({
      type: 'team',
      objectId: team,
      title: NAME,
      in: null,
      archived: false,
      missingConnections: 0,
    })
    expect(await things()).toEqual(before)
    for (const who of [a, b, c]) {
      expect((await meOf(who)).teams.map((t) => t.id)).toEqual([team])
      await ok(inTeam(who, team), 'GET', `/projects/${project}`)
    }
    expect((await listed(a)).all).toBe(0)
    // Undo pressed twice is answered the same, and changes nothing.
    expect((await restore(a, id)).title).toBe(NAME)
    expect(await things()).toEqual(before)
  })

  it('cannot be restored by a member, or deleted for ever by one', async () => {
    const id = await removed()
    for (const who of [b, outsider]) {
      expect((await restoring(who, id)).statusCode).toBe(404)
      expect((await send(who, 'DELETE', `/deletions/${id}`)).statusCode).toBe(404)
    }
    expect(typeOf(await restoring(inTeam(b, team), id))).toEqual([403, notAMember])
    expect(await closedUntil()).toBe(LAST)
  })

  it('can be deleted again once it is back, and only the newer entry brings it back', async () => {
    const first = await removed()
    await restore(a, first)
    now = new Date('2026-12-30T10:00:00Z')
    const second = await removed()
    expect(typeOf(await restoring(a, first))).toEqual([409, DELETION_REFUSALS.deletedAgain])
    expect(typeOf(await send(a, 'DELETE', `/deletions/${first}`))).toEqual([
      409,
      DELETION_REFUSALS.deletedAgain,
    ])
    await restore(a, second)
    expect(await closedUntil()).toBeNull()
  })

  it('needs its right name', async () => {
    for (const name of ['Marsh', 'marsh lane', `${NAME}.`]) {
      expect(typeOf(await removal(a, team, name))).toEqual([422, otherName])
    }
    expect([await closedUntil(), (await listed(a)).all]).toEqual([null, 0])
    expect((await removal(a, team, ` ${NAME} `)).statusCode).toBe(200)
  })

  it('is deleted by its owner only', async () => {
    expect(typeOf(await removal(b))).toEqual([403, TEAM_REFUSALS.ownerOnly])
    expect(await closedUntil()).toBeNull()
  })
})

describe('the clean-up', () => {
  it('removes a team when its last day is over, and not before', async () => {
    const id = await removed()
    now = new Date('2027-01-27T10:59:59Z')
    await sweep()
    expect((await listed(a)).deletions).toMatchObject([{ id, daysLeft: 0 }])
    expect(await closedUntil()).toBe(LAST)

    now = LATER
    await sweep()
    // The bare entry stays for as long again, as that of any thing does.
    expect(await tablesWith(team)).toEqual(['deletions'])
    expect(await tablesWith(NAME)).toEqual([])
    expect(typeOf(await restoring(a, id))).toEqual([409, DELETION_REFUSALS.expired])
  })

  it('leaves a team that was restored', async () => {
    const before = await things()
    await restore(a, await removed())
    now = new Date('2027-03-28T10:00:00Z')
    await sweep()
    expect(await things()).toEqual(before)
  })

  it('leaves a closed team whose entry is missing until its days are over', async () => {
    await removed()
    await a.db.execute(sql`delete from deletions`)
    await sweep()
    expect(await closedUntil()).toBe(LAST)
    await sweep(LATER)
    expect(await closedUntil()).toBeUndefined()
  })

  it('removes one that was deleted for ever, or emptied, the next time it runs', async () => {
    const second = await makeTeam(a, a, 'Mill Road')
    const open = await makeTeam(a, a, 'Open')
    await ok(a, 'DELETE', `/deletions/${await removed()}`)
    now = new Date(now.getTime() + 1000)
    await sweep()
    expect(await tablesWith(team)).toEqual([])

    await removed(second, 'Mill Road')
    const { newest } = await listed(a)
    await ok(a, 'DELETE', `/deletions?upTo=${newest}&count=1`)
    now = new Date(now.getTime() + 1000)
    await sweep()
    expect(await tablesWith(second)).toEqual([])
    expect((await meOf(a)).teams.map((t) => t.id)).toEqual([open])
  })

  it('removes the other teams when one of them fails', async () => {
    const second = await makeTeam(a, a, 'Mill Road')
    await removed()
    await removed(second, 'Mill Road')
    // No way leads to this: a team without an owner, whose files would go nowhere.
    await a.db.execute(sql`
      update workspace_members set role = 'member' where workspace_id = ${team}`)
    await expect(sweepTeams(a.db, LATER)).rejects.toThrow('1 of 2')
    expect(await tablesWith(second)).toEqual(['deletions'])
    expect(await closedUntil()).toBe(LAST)
  })
})

describe('the files of a team', () => {
  /** What there is, with the entries of the lists, and the files with what is in them. */
  const all = async () => ({
    ...(await things()),
    deletions: (await a.db.execute(sql`select to_jsonb(d) as row from deletions d order by id`))
      .rows,
    stored: [...storage.kept].map(([key, { body }]) => [key, body.toString('base64')]).sort(),
  })
  /** A team full of things. Who filled it has no private workspace after that, and goes. */
  async function full(owner: Harness, mark: string): Promise<WorkspaceId> {
    const { id } = await filledTeam(a, (await meOf(owner)).id, mark, (maker, text) =>
      fill(maker, text, `shared-${mark}`),
    )
    await a.db.execute(sql`delete from users where email like 'maker-of-%'`)
    return id
  }

  it('go with it, and nothing of any other workspace does', async () => {
    // The owner's private workspace, which has them for a moment, and a team beside it.
    await fill(a, 'private', 'shared-private')
    await setPhoto(a, '/me/avatar', 'a')
    await setPhoto(inTeam(b, team), '/me/avatar', 'b')
    const other = await full(outsider, 'other')
    expect([...storage.kept.keys()].some((key) => key.includes(other))).toBe(true)
    const before = await all()

    const gone = await full(a, 'gone')
    const ofTeam = [...storage.kept.keys()].filter((key) => key.includes(gone))
    expect(ofTeam.length).toBeGreaterThan(1)
    // Each table that has a workspace has something of it, so that each is seen to go.
    await a.db.execute(sql`
      insert into invitations (id, workspace_id, token_hash, created_at, expires_at)
      values (${FILE}, ${gone}, 'x', ${START}, ${START})`)
    await a.db.execute(sql`
      insert into save_marks (workspace_id, editor, save) values (${gone}, 'editor-1', 7)`)
    const { id: owner } = await meOf(a)
    await a.db.execute(sql`update tasks set assignee_id = ${owner} where workspace_id = ${gone}`)
    await a.db.execute(sql`
      insert into reminders (workspace_id, object_type, object_id, on_day, created_at)
      values (${gone}, 'task', ${FILE}, '2026-12-30', ${START})`)
    await a.db.execute(sql`
      insert into links (id, workspace_id, from_type, from_id, to_type, to_id, kind)
      values (${FILE}, ${gone}, 'task', ${FILE}, 'note', ${FILE}, 'belongs')`)
    await a.db.execute(sql`
      insert into unlinked_dismissed
        (workspace_id, target_type, target_id, source_type, source_id, excerpt, created_at)
      values (${gone}, 'task', ${FILE}, 'note', ${FILE}, 'x', ${START})`)
    const mine = await all()
    const { rows: tables } = await a.db.execute<{ name: string }>(sql`
      select table_name as name from information_schema.columns
      where table_schema = 'public' and column_name = 'workspace_id' order by 1`)
    const empty = []
    for (const { name } of tables) {
      const { rows } = await a.db.execute(
        sql`select 1 from ${sql.identifier(name)} where workspace_id = ${gone} limit 1`,
      )
      if (rows.length === 0) empty.push(name)
    }
    expect(empty).toEqual([])

    const id = await removed(gone, 'gone team')
    await restore(a, id)
    await a.db.execute(sql`delete from deletions where id = ${id}`)
    expect(await all()).toEqual(mine)

    await ok(a, 'DELETE', `/deletions/${await removed(gone, 'gone team')}`)
    now = new Date(now.getTime() + 1)
    await sweep()
    expect(await all()).toEqual(before)
  })

  it('go also where one was let go of already, and could still be put back', async () => {
    const key = await fileOf(team, FILE)
    await a.db.execute(sql`
      insert into file_deletes (id, file_id, due_at)
      values (${FILE}, ${FILE}, '2027-06-01T00:00:00Z')`)
    await ok(a, 'DELETE', `/deletions/${await removed()}`)
    now = new Date(now.getTime() + 1)
    await sweep()
    expect(storage.kept.has(key)).toBe(false)
  })

  it('wait for a store that does not answer', async () => {
    const key = await fileOf(team, FILE)
    await ok(a, 'DELETE', `/deletions/${await removed()}`)
    now = new Date(now.getTime() + 1)
    await sweepTeams(a.db, now)
    expect(storage.kept.has(key)).toBe(true)
    expect(await tablesWith(team)).toEqual(['files'])
    const down = { ...storage.store, remove: () => Promise.reject(new Error('down')) }
    await expect(sweepFiles(a.db, down, now)).rejects.toThrow('1 of 1')
    expect(await sweepFiles(a.db, storage.store, now)).toBe(1)
    expect([storage.kept.has(key), await tablesWith(team)]).toEqual([false, []])
  })

  it('are not kept for a card that was being fetched when the team went', async () => {
    const project = await createProject(inTeam(a, team), 'Viewings')
    await ok(inTeam(a, team), 'POST', '/resources', {
      owner: { type: 'project', id: project },
      url: 'https://example.com/',
    })
    await a.db.execute(sql`update resources set preview_state = 'pending'`)
    const create = { width: 32, height: 32, channels: 3, background: '#c00' } as const
    const image = await sharp({ create }).png().toBuffer()
    const html = Buffer.from('<title>T</title><link rel="icon" href="/i.png">')
    const previewer: Previewer = {
      page: async () => ({ facts: readPage(html, 'utf-8', new URL('https://example.com/')) }),
      image: async () => {
        await ok(a, 'DELETE', `/deletions/${await removed()}`)
        await sweepTeams(a.db, new Date(now.getTime() + 1))
        return image
      },
    }
    await previewPending(a.db, storage.store, previewer, () => now)
    expect(await closedUntil()).toBeUndefined()
    expect([...storage.kept.keys()]).toEqual([])
  })
})

describe('at the same moment', () => {
  it('a restore that waits for the clean-up says that the days are over', async () => {
    const id = await removed()
    const res = await expectBlockedWhile(
      a,
      (tx) => sweepTeams(within(tx), LATER),
      () => restoring(a, id),
    )
    expect(typeOf(res)).toEqual([409, DELETION_REFUSALS.expired])
    expect(await closedUntil()).toBeUndefined()
  })

  it('the clean-up passes over a team that a restore has, and takes the others', async () => {
    const before = await things()
    const second = await makeTeam(a, a, 'Mill Road')
    const ids = [await removed(), await removed(second, 'Mill Road')]
    await a.db.transaction(async (tx) => {
      // As the restore does it, which is not finished.
      await tx.update(workspaces).set({ deletedUntil: null }).where(eq(workspaces.id, team))
      await sweepTeams(a.db, LATER)
      expect(await tablesWith(second)).toEqual(['deletions'])
    })
    await sweepTeams(a.db, LATER)
    expect(await closedUntil()).toBeNull()
    for (const id of ids) await a.db.execute(sql`delete from deletions where id = ${id}`)
    expect(await things()).toEqual(before)
  })

  it('the clean-up waits for no change for long, and looks again at who came back', async () => {
    const held = await makeTeam(a, a, 'Mill Road')
    await a.db.execute(sql`update workspaces set deleted_until = ${START} where id = ${held}`)
    const id = await removed()
    await a.db.transaction(async (tx) => {
      await tx.execute(sql`update projects set name = 'Later' where workspace_id = ${held}`)
      const sweeping = expect(sweepTeams(a.db, LATER)).rejects.toThrow('1 of 2')
      // It has found both teams by now, and is at the first, whose project is held.
      await vi.waitFor(async () => {
        const { rows } = await a.db.execute(sql`
          select 1 from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`)
        expect(rows).toHaveLength(1)
      })
      await restore(a, id)
      await sweeping
    })
    expect(await closedUntil()).toBeNull()
    await sweepTeams(a.db, LATER)
    expect(await tablesWith(held)).toEqual([])
  })

  it('the server does not clean up twice at once', async () => {
    vi.useFakeTimers({ toFake: ['setInterval'] })
    const app = await buildApp({
      env: a.env,
      db: a.db,
      modules: a.modules,
      hub: hubSource,
      clock: () => LATER,
    })
    try {
      await removed()
      const sent = vi.spyOn(Query.prototype, 'submit')
      const times = () =>
        (sent.mock.contexts as { text: string }[]).filter(({ text }) =>
          /"deleted_until" <.* order by/.test(text),
        ).length
      await a.db.transaction(async (tx) => {
        await tx.execute(sql`update projects set name = 'Later' where workspace_id = ${team}`)
        for (let minute = 0; minute < 3; minute += 1) vi.advanceTimersByTime(60_000)
        await vi.waitFor(() => expect(times()).toBe(1))
      })
      await vi.waitFor(async () => expect(await closedUntil()).toBeUndefined())
      // And it goes on afterwards.
      await vi.waitFor(() => {
        vi.advanceTimersByTime(60_000)
        expect(times()).toBeGreaterThan(1)
      })
    } finally {
      await app.close()
      vi.restoreAllMocks()
      vi.useRealTimers()
    }
  })

  it('a delete waits for what is done to the list of its owner', async () => {
    const { workspaceId } = await meOf(a)
    const res = await expectBlockedWhile(
      a,
      (tx) => lockDeletions(tx, workspaceId),
      () => removal(a),
    )
    expect(res.statusCode).toBe(200)
  })

  it('two deletes make one entry', async () => {
    const answers = (await Promise.all([removal(a), removal(a)])).map(typeOf)
    expect(answers.sort()).toEqual([
      [200, null],
      [403, notAMember],
    ])
    expect((await listed(a)).all).toBe(1)
  })

  it('what waited for the delete changes nothing in the closed team', async () => {
    const member = (await meOf(b)).id
    const joining = (await meOf(outsider)).id
    await ok(inTeam(a, team), 'POST', '/teams/this/invitations')
    await ok(outsider, 'PATCH', '/auth/me', { givenName: 'Sam' })
    const before = await things()
    const actor = await actorOf(a)
    const closing = (tx: Tx) => removeTeam(within(tx), actor, NAME)
    for (const late of [
      () => send(inTeam(a, team), 'PATCH', '/teams/this', { name: 'Other' }),
      // It would end the open link too.
      () => send(inTeam(a, team), 'DELETE', `/teams/this/members/${member}`),
      () => send(inTeam(b, team), 'POST', '/teams/this/leave'),
    ]) {
      expect(typeOf(await expectBlockedWhile(a, closing, late))).toEqual([403, notAMember])
      await restore(a, (await listed(a)).deletions[0]!.id)
    }
    await expectBlockedWhile(a, closing, () =>
      expect(a.db.transaction((tx) => join(tx, team, joining, now))).rejects.toMatchObject({
        shown: { detail: 'Team not found' },
      }),
    )
    await restore(a, (await listed(a)).deletions[0]!.id)
    expect(await things()).toEqual(before)
  })
})
