import { TEAM_REFUSALS, type UserId, type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import type { Tx } from '../../src/platform/db/client'
import { sweepDeletions } from '../../src/shell/deletions'
import { endMembership } from '../../src/shell/teams/service'
import { createMeeting, createProject, createTask } from '../helpers/builders'
import { ok, remove, restore, send } from '../helpers/deletions'
import { appWithUser, expectBlockedWhile, type Harness, secondUser } from '../helpers/harness'
import { addMember, inTeam, makeTeam, removeMember } from '../helpers/teams'

/** In a team each member has reminders of their own, and a delete takes those of all. */
const START = '2026-12-01T09:00:00Z'
const EARLY = '2026-12-10'
const LATE = '2026-12-20'
const DAY_MS = 86_400_000
const MONTHLY = { kind: 'rule', rule: 'FREQ=MONTHLY;BYMONTHDAY=1' } as const

let now = new Date(START)
let a: Harness
let b: Harness
let team: WorkspaceId
/** A and B in the team. */
let A: Harness
let B: Harness

beforeAll(async () => {
  a = await appWithUser('a@example.com', { env: { teams: true }, clock: () => now })
  b = await secondUser(a, 'b@example.com')
})
afterAll(async () => {
  await a?.stop()
})
beforeEach(async () => {
  now = new Date(START)
  team = await makeTeam(a, a)
  await addMember(a, team, b)
  A = inTeam(a, team)
  B = inTeam(b, team)
})

const idOf = async (who: Harness) => (await ok<{ id: UserId }>(who, 'GET', '/auth/me')).id

type Shown = { object: { id: string }; onDay: string; why: string | null }
/** The id, the day and the reason of each of the person's reminders. */
async function mine(who: Harness, view = 'list') {
  const { reminders } = await ok<{ reminders: Shown[] }>(who, 'GET', `/reminders?view=${view}`)
  return reminders.map((r) => [r.object.id, r.onDay, r.why])
}

const remind = (who: Harness, type: string, id: string, onDay: string, why: string | null) =>
  ok(who, 'PUT', `/reminders/${type}/${id}`, { onDay, why })

const newTask = async (title = 'Paint the fence') =>
  createTask(A, await createProject(A, 'Garden'), title)

/** A task that both have a reminder on. */
async function remindedTask() {
  const id = await newTask()
  await remind(A, 'task', id, EARLY, 'Buy paint')
  await remind(B, 'task', id, LATE, 'Lend a brush')
  return {
    id,
    ofA: [[id, EARLY, 'Buy paint']],
    ofB: [[id, LATE, 'Lend a brush']],
  }
}

/** A series of two parts; the first ends where the second begins. */
async function twoParts() {
  const { meetingId: first } = await createMeeting(A, {
    title: 'Review',
    startsLocal: '2026-12-08T09:00',
    rrule: 'FREQ=WEEKLY;BYDAY=TU',
  })
  const { meetingId: second } = await ok(A, 'POST', `/meetings/${first}/successors`, {
    from: '2027-01-05T09:00',
    startsLocal: '2027-01-05T10:00',
  })
  return { first: first as string, second: second as string }
}

const typeOf = (res: { statusCode: number; body: string }) => [
  res.statusCode,
  res.statusCode < 400 ? null : JSON.parse(res.body).type,
]

const rowsOn = async (table: 'reminders' | 'member_reminders', id: string) =>
  a.db.$count(sql`${sql.identifier(table)} where object_id = ${id}`)

describe('two members with a reminder on one task', () => {
  it('see each their own, in every view', async () => {
    const { id, ofA, ofB } = await remindedTask()
    expect(await mine(A)).toEqual(ofA)
    expect(await mine(B)).toEqual(ofB)
    for (const [who, onDay, why] of [
      [A, EARLY, 'Buy paint'],
      [B, LATE, 'Lend a brush'],
    ] as const) {
      const one = await ok(who, 'GET', `/reminders/task/${id}`)
      expect(one.reminder).toMatchObject({ onDay, why })
      const range = `/reminders?view=calendar&from=${EARLY}&to=${LATE}`
      const { entries } = await ok<{ entries: { day: string }[] }>(who, 'GET', range)
      expect(entries.map((e) => e.day)).toEqual([onDay])
      expect((await ok(who, 'GET', '/tasks?view=all')).reminders).toEqual({ [id]: onDay })
      const related = await ok(who, 'GET', `/relations?type=task&id=${id}&goes=true`)
      expect(related.goes.reminders).toBe(1)
    }
    now = new Date(`${EARLY}T09:00:00Z`)
    expect(await mine(A, 'due')).toEqual(ofA)
    expect(await mine(B, 'due')).toEqual([])
  })

  it('set and dismiss only their own', async () => {
    const { id, ofB } = await remindedTask()
    await remind(A, 'task', id, '2026-12-11', null)
    expect(await mine(A)).toEqual([[id, '2026-12-11', null]])
    expect(await mine(B)).toEqual(ofB)
    await ok(A, 'DELETE', `/reminders/task/${id}`)
    expect(await mine(A)).toEqual([])
    expect(await mine(B)).toEqual(ofB)
  })

  it('have them back, whoever deleted and whoever restored', async () => {
    const { id, ofA, ofB } = await remindedTask()
    const before = await a.db.execute(sql`select * from member_reminders order by user_id`)
    const deletion = await remove(A, `/tasks/${id}`)
    expect([await mine(A), await mine(B)]).toEqual([[], []])
    expect(await rowsOn('member_reminders', id)).toBe(0)
    await restore(B, deletion)
    expect([await mine(A), await mine(B)]).toEqual([ofA, ofB])
    const after = await a.db.execute(sql`select * from member_reminders order by user_id`)
    expect(after.rows).toEqual(before.rows)
  })

  it('do not get back that of one who has left', async () => {
    const { id, ofA } = await remindedTask()
    const deletion = await remove(B, `/tasks/${id}`)
    await removeMember(a, team, b)
    await restore(A, deletion)
    expect(await mine(A)).toEqual(ofA)
    expect(await rowsOn('member_reminders', id)).toBe(1)
  })

  it('have their own again where one was left on the deleted task', async () => {
    const { id, ofA, ofB } = await remindedTask()
    const deletion = await remove(A, `/tasks/${id}`)
    await a.db.execute(sql`
      insert into member_reminders
        (workspace_id, object_type, object_id, user_id, on_day, why, created_at)
      values (${team}, 'task', ${id}, ${await idOf(b)}, '2026-12-12', 'Left', ${START})`)
    await restore(A, deletion)
    expect([await mine(A), await mine(B)]).toEqual([ofA, ofB])
  })

  it('lose theirs when they leave, and nobody else does', async () => {
    const { id, ofA } = await remindedTask()
    await ok(B, 'POST', '/teams/this/leave')
    expect(await mine(A)).toEqual(ofA)
    expect(await rowsOn('member_reminders', id)).toBe(1)
  })
})

describe('of a series', () => {
  it('a part lends that of each member, and has both again', async () => {
    const { first, second } = await twoParts()
    await remind(A, 'meeting', first, EARLY, 'Slides')
    await remind(A, 'meeting', second, LATE, 'Room')
    await remind(B, 'meeting', first, LATE, 'Minutes')
    const before = [await mine(A), await mine(B)]
    const deletion = await remove(A, `/meetings/${first}`)
    // Each has one on what stays, made of their own only.
    expect(await mine(A)).toEqual([[second, EARLY, 'Slides']])
    expect(await mine(B)).toEqual([[second, LATE, 'Minutes']])
    await restore(B, deletion)
    expect([await mine(A), await mine(B)]).toEqual(before)
  })

  it('both parts are deleted and come back in the same order', async () => {
    const { first, second } = await twoParts()
    await remind(A, 'meeting', first, EARLY, 'Slides')
    await remind(B, 'meeting', first, LATE, 'Minutes')
    await remind(B, 'meeting', second, EARLY, 'Room')
    const before = [await mine(A), await mine(B)]
    const one = await remove(A, `/meetings/${first}`)
    const two = await remove(B, `/meetings/${second}/occurrences?from=2027-01-05T10:00`)
    expect([await mine(A), await mine(B)]).toEqual([[], []])
    // What is in the copy of the second goes to each of the two it is of.
    await restore(B, one)
    expect(await mine(A)).toEqual([[first, EARLY, 'Slides']])
    expect(await mine(B)).toEqual([[first, LATE, 'Minutes']])
    await restore(A, two)
    expect([await mine(A), await mine(B)]).toEqual(before)
  })

  it('one who is done with what shows leaves the other’s as it is', async () => {
    const { first, second } = await twoParts()
    await remind(A, 'meeting', first, EARLY, 'Slides')
    await remind(A, 'meeting', second, LATE, 'Room')
    await remind(B, 'meeting', first, EARLY, 'Minutes')
    const deletion = await remove(A, `/meetings/${first}`)
    await ok(A, 'DELETE', `/reminders/meeting/${second}`)
    expect(await mine(A)).toEqual([])
    expect(await mine(B)).toEqual([[second, EARLY, 'Minutes']])
    await restore(A, deletion)
    expect(await mine(B)).toEqual([[first, EARLY, 'Minutes']])
  })

  it.each(['the one', 'the other'])(
    'what did not show goes home for %s who is done with it',
    async (who) => {
      const { first, second } = await twoParts()
      for (const one of [A, B]) {
        await remind(one, 'meeting', first, LATE, 'Hidden')
        await remind(one, 'meeting', second, EARLY, 'Shown')
      }
      const deletion = await remove(A, `/meetings/${first}`)
      const [done, still] = who === 'the one' ? [A, B] : [B, A]
      await ok(done, 'DELETE', `/reminders/meeting/${second}`)
      await restore(A, deletion)
      expect(await mine(done)).toEqual([[first, LATE, 'Hidden']])
      expect(await mine(still)).toEqual([
        [second, EARLY, 'Shown'],
        [first, LATE, 'Hidden'],
      ])
    },
  )

  it('a lent one of somebody who has left does not come back', async () => {
    const { first, second } = await twoParts()
    await remind(A, 'meeting', first, EARLY, 'Slides')
    await remind(B, 'meeting', first, LATE, 'Minutes')
    const one = await remove(A, `/meetings/${first}`)
    const two = await remove(A, `/meetings/${second}/occurrences?from=2027-01-05T10:00`)
    await removeMember(a, team, b)
    await restore(A, one)
    await restore(A, two)
    expect(await mine(A)).toEqual([[first, EARLY, 'Slides']])
    expect(await rowsOn('member_reminders', first)).toBe(1)
    expect(await rowsOn('member_reminders', second)).toBe(0)
  })

  it('after 30 days what was lent stays with each', async () => {
    const { first, second } = await twoParts()
    await remind(A, 'meeting', first, EARLY, 'Slides')
    await remind(B, 'meeting', first, LATE, 'Minutes')
    await remove(A, `/meetings/${first}`)
    await sweepDeletions(a.db, new Date(now.getTime() + 40 * DAY_MS))
    expect(await mine(A)).toEqual([[second, EARLY, 'Slides']])
    expect(await mine(B)).toEqual([[second, LATE, 'Minutes']])
    const { rows } = await a.db.execute(
      sql`select 1 from member_reminders where object_id = ${second} and parts is not null`,
    )
    expect(rows).toEqual([])
  })

  describe('of three parts, whose last has those of two members in its copy', () => {
    /** A has one on the first, B on the second; all three are deleted, the first two days sooner. */
    async function allGone() {
      const { first, second } = await twoParts()
      const { meetingId: third } = await ok(A, 'POST', `/meetings/${second}/successors`, {
        from: '2027-02-02T10:00',
        startsLocal: '2027-02-02T11:00',
      })
      await remind(A, 'meeting', first, EARLY, 'Slides')
      await remind(B, 'meeting', second, LATE, 'Minutes')
      const one = await remove(A, `/meetings/${first}`)
      now = new Date(now.getTime() + 2 * DAY_MS)
      const two = await remove(A, `/meetings/${second}`)
      const three = await remove(A, `/meetings/${third}/occurrences?from=2027-02-02T11:00`)
      return { second, third, one, two, three }
    }

    /** With the first gone for good, what it lent is of the last; B's goes back to the second. */
    async function othersComeBack({
      second,
      third,
      two,
      three,
    }: Awaited<ReturnType<typeof allGone>>) {
      await restore(A, three)
      expect(await mine(A)).toEqual([[third, EARLY, 'Slides']])
      expect(await mine(B)).toEqual([[third, LATE, 'Minutes']])
      await restore(A, two)
      expect(await mine(A)).toEqual([[third, EARLY, 'Slides']])
      expect(await mine(B)).toEqual([[second, LATE, 'Minutes']])
    }

    it('the first is deleted for ever', async () => {
      const gone = await allGone()
      await ok(A, 'DELETE', `/deletions/${gone.one}`)
      await othersComeBack(gone)
    })

    it('the days of the first are over', async () => {
      const gone = await allGone()
      await sweepDeletions(a.db, new Date('2027-01-01T09:00:00Z'))
      expect((await send(A, 'POST', `/deletions/${gone.one}/restore`)).statusCode).toBe(409)
      await othersComeBack(gone)
    })
  })

  it('a change that is undone gives each theirs on the one series', async () => {
    const { first, second } = await twoParts()
    await remind(A, 'meeting', first, LATE, 'Room')
    await remind(A, 'meeting', second, EARLY, 'Slides')
    await remind(B, 'meeting', second, LATE, 'Minutes')
    await ok(A, 'POST', `/meetings/${second}/rejoin`)
    expect(await mine(A)).toEqual([[first, EARLY, 'Slides']])
    expect(await mine(B)).toEqual([[first, LATE, 'Minutes']])
  })

  it('what the copy of a gone part held for another is in the copy of that one', async () => {
    const { first, second } = await twoParts()
    await remind(A, 'meeting', first, EARLY, 'Slides')
    await remind(B, 'meeting', first, LATE, 'Minutes')
    const one = await remove(A, `/meetings/${first}`)
    const two = await remove(A, `/meetings/${second}/occurrences?from=2027-01-05T10:00`)
    await ok(A, 'DELETE', `/deletions/${two}`)
    await restore(B, one)
    expect(await mine(A)).toEqual([[first, EARLY, 'Slides']])
    expect(await mine(B)).toEqual([[first, LATE, 'Minutes']])
  })
})

describe('the next task of a repeating one', () => {
  it('stays when another member has a reminder on it', async () => {
    const projectId = await createProject(A, 'Flat')
    const body = { projectId, title: 'Rent', scheduledOn: '2026-12-01', repeat: MONTHLY }
    const nextOf = async () => {
      const { id } = await ok<{ id: string }>(A, 'POST', '/tasks', body)
      const { nextId } = await ok<{ nextId: string }>(A, 'PATCH', `/tasks/${id}`, {
        status: 'done',
      })
      return { id, nextId }
    }
    const [free, reminded] = [await nextOf(), await nextOf()]
    await remind(B, 'task', reminded.nextId, LATE, null)
    for (const { id } of [free, reminded]) await ok(A, 'PATCH', `/tasks/${id}`, { status: 'todo' })
    expect((await send(A, 'GET', `/tasks/${free.nextId}`)).statusCode).toBe(404)
    expect((await send(A, 'GET', `/tasks/${reminded.nextId}`)).statusCode).toBe(200)
    expect(await mine(B)).toEqual([[reminded.nextId, LATE, null]])
  })
})

describe('a reminder is of the workspace of its thing', () => {
  it('and none is written for a thing of another', async () => {
    const own = await createTask(a, await createProject(a, 'Private'), 'Mine alone')
    const other = await makeTeam(a, a, 'Other team')
    const O = inTeam(a, other)
    const theirs = await createTask(O, await createProject(O, 'Theirs'), 'Of the other team')
    const ofTeam = await newTask()
    const body = { onDay: LATE, why: null }
    const again = { ...body, createdAt: START }
    for (const [who, id] of [
      [A, own],
      [A, theirs],
      [O, ofTeam],
      [a, ofTeam],
    ] as const) {
      expect((await send(who, 'PUT', `/reminders/task/${id}`, body)).statusCode).toBe(404)
      const undone = await send(who, 'POST', `/reminders/task/${id}/restore`, again)
      expect(undone.statusCode).toBe(404)
      expect(await rowsOn('reminders', id)).toBe(0)
      expect(await rowsOn('member_reminders', id)).toBe(0)
    }
  })

  it('and the lists of a person’s two places have nothing of each other', async () => {
    const own = await createTask(a, await createProject(a, 'Private'), 'Mine alone')
    await ok(a, 'PUT', `/reminders/task/${own}`, { onDay: EARLY, why: 'Private' })
    const { ofA } = await remindedTask()
    expect(await mine(a)).toContainEqual([own, EARLY, 'Private'])
    expect(await mine(a)).not.toContainEqual(ofA[0])
    expect(await mine(A)).toEqual(ofA)
    expect(await rowsOn('member_reminders', own)).toBe(0)
  })
})

describe('a member is removed at the same time', () => {
  const removal = async (who: Harness) => {
    const id = await idOf(who)
    const ctx = { workspaceId: team, isTeam: true, zone: 'UTC', by: id, now }
    return (tx: Tx) => endMembership(tx, ctx, id)
  }

  it('as they set a reminder: there is none, and they are told why', async () => {
    const id = await newTask()
    const res = await expectBlockedWhile(a, await removal(b), () =>
      send(B, 'PUT', `/reminders/task/${id}`, { onDay: LATE, why: null }),
    )
    expect(typeOf(res)).toEqual([403, TEAM_REFUSALS.notAMember])
    expect(await rowsOn('member_reminders', id)).toBe(0)
  })

  it('as the task is restored: it comes back without theirs', async () => {
    const { id, ofA } = await remindedTask()
    const deletion = await remove(A, `/tasks/${id}`)
    const res = await expectBlockedWhile(a, await removal(b), () =>
      send(A, 'POST', `/deletions/${deletion}/restore`),
    )
    expect(typeOf(res)).toEqual([200, null])
    expect(await mine(A)).toEqual(ofA)
    expect(await rowsOn('member_reminders', id)).toBe(1)
  })
})
