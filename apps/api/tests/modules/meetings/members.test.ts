import type { CalendarEntry, MeetingOccurrence, MeetingSeries, WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { Query } from 'pg'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Tx } from '../../../src/platform/db/client'
import { getMeeting } from '../../../src/modules/meetings/queries'
import { createMeeting, createPerson } from '../../helpers/builders'
import { ok, remove, restore, send } from '../../helpers/deletions'
import { expectBlockedWhile, type Harness, secondUser, setupWith } from '../../helpers/harness'
import { addMember, inTeam, makeTeam, removeMember } from '../../helpers/teams'

/** Who takes part in a team's meeting: all who are in the team, or some of them. */
const cleanups: (() => Promise<void>)[] = []
afterEach(async () => {
  for (const stop of cleanups.splice(0)) await stop()
})

const FIRST = '2026-12-08T09:00'
const SECOND = '2026-12-15T09:00'
const SPLIT = '2027-01-05T09:00'
const LATER = '2027-01-12T09:00'
const weekly = {
  title: 'Review',
  startsLocal: FIRST,
  timeZone: 'Europe/London',
  rrule: 'FREQ=WEEKLY;BYDAY=TU',
}

type Person = { ctx: Harness; id: string; name: string }

async function setup() {
  let now = new Date('2026-12-01T09:00:00Z').getTime()
  // Every write at a moment of its own.
  const ctx = await setupWith(cleanups, undefined, {
    clock: () => new Date((now += 1000)),
    env: { teams: true },
  })
  const person = async (account: Harness, name: string): Promise<Person> => {
    await ok(account, 'PATCH', '/auth/me', { givenName: name })
    const { id } = await ok<{ id: string }>(account, 'GET', '/auth/me')
    return { ctx: account, id, name }
  }
  const ada = await person(ctx, 'Ada')
  const team = await makeTeam(ctx, ctx)
  const join = async (name: string, zone?: string): Promise<Person> => {
    const one = await person(await secondUser(ctx, `${name}@example.com`, zone), name)
    await addMember(ctx, team, one.ctx)
    return { ...one, ctx: inTeam(one.ctx, team) }
  }
  const bea = await join('Bea')
  const cy = await join('Cy')
  return { ctx, team, inIt: inTeam(ctx, team), ada, bea, cy, join }
}

/** What the tables say of who takes part in each meeting there is, by its id. */
async function kept(ctx: Harness) {
  const { rows } = await ctx.db.execute(sql`
    select m.id::text, m.whole_team as whole,
      coalesce(array_agg(a.user_id::text order by a.user_id)
        filter (where a.user_id is not null), '{}') as members
    from meetings m left join meeting_members a on a.meeting_id = m.id
    group by m.id`)
  return Object.fromEntries(
    (rows as { id: string; whole: boolean; members: string[] }[]).map(({ id, ...who }) => [
      id,
      who,
    ]),
  )
}
const WHOLE = { whole: true, members: [] }
const only = (...people: Person[]) => ({ whole: false, members: people.map((p) => p.id).sort() })

const series = (ctx: Harness, id: string) => ok<MeetingSeries>(ctx, 'GET', `/meetings/${id}`)
const names = async (ctx: Harness, id: string) =>
  (await series(ctx, id)).members?.people.map((p) => p.name)
const split = (ctx: Harness, id: string, changes: object) =>
  ok<MeetingOccurrence>(ctx, 'POST', `/meetings/${id}/successors`, { from: SPLIT, ...changes })

describe('the members of a team’s meeting', () => {
  it('are the whole team when nothing is said, and who joins later', async () => {
    const { ctx, inIt, join, ada } = await setup()
    const made = await createMeeting(inIt, weekly)
    expect(made.members).toEqual({
      wholeTeam: true,
      people: [
        { id: ada.id, name: 'Ada', avatarId: null },
        expect.objectContaining({ name: 'Bea' }),
        expect.objectContaining({ name: 'Cy' }),
      ],
    })
    expect(made.attendees).toEqual([])
    await join('Dee')
    expect(await names(inIt, made.meetingId)).toEqual(['Ada', 'Bea', 'Cy', 'Dee'])
    expect(await kept(ctx)).toEqual({ [made.meetingId]: WHOLE })
  })

  it('are the ones that were chosen, and nobody who joins later', async () => {
    const { ctx, inIt, join, bea, cy } = await setup()
    const made = await createMeeting(inIt, {
      ...weekly,
      members: [cy.id, bea.id, cy.id] as never,
    })
    await join('Dee')
    const { members } = await series(inIt, made.meetingId)
    expect(members).toEqual({
      wholeTeam: false,
      people: [
        { id: bea.id, name: 'Bea', avatarId: null },
        { id: cy.id, name: 'Cy', avatarId: null },
      ].sort((a, b) => (a.id < b.id ? -1 : 1)),
    })
    expect(await kept(ctx)).toEqual({ [made.meetingId]: only(bea, cy) })
  })

  it('are on the calendar when they are not the whole team', async () => {
    const { inIt, bea } = await setup()
    await createMeeting(inIt, { ...weekly, title: 'All', rrule: null })
    await createMeeting(inIt, {
      ...weekly,
      title: 'One',
      rrule: null,
      members: [bea.id] as never,
    })
    const { entries } = await ok<{ entries: CalendarEntry[] }>(
      inIt,
      'GET',
      '/meetings?view=calendar&from=2026-12-01&to=2026-12-31',
    )
    expect(Object.fromEntries(entries.map((e) => [e.title, e.members]))).toEqual({
      All: null,
      One: [{ id: bea.id, name: 'Bea', avatarId: null }],
    })
  })

  it('and nobody, when all of them have left', async () => {
    const { inIt, bea } = await setup()
    await createMeeting(inIt, { ...weekly, rrule: null, members: [bea.id] as never })
    await ok(inIt, 'DELETE', `/teams/this/members/${bea.id}`)
    const { entries } = await ok<{ entries: CalendarEntry[] }>(
      inIt,
      'GET',
      '/meetings?view=calendar&from=2026-12-01&to=2026-12-31',
    )
    expect(entries.map((e) => e.members)).toEqual([[]])
  })

  it('are nobody’s on the calendar of a private workspace, nor is a task', async () => {
    const { ctx } = await setup()
    await createMeeting(ctx, { ...weekly, rrule: null })
    const { projects } = await ok<{ projects: { id: string }[] }>(ctx, 'GET', '/projects')
    const projectId = projects[0]!.id
    await ok(ctx, 'POST', '/tasks', { projectId, title: 'Paint', scheduledOn: '2026-12-02' })
    const range = 'view=calendar&from=2026-12-01&to=2026-12-31'
    for (const path of ['/meetings', '/tasks']) {
      const { entries } = await ok<{ entries: CalendarEntry[] }>(ctx, 'GET', `${path}?${range}`)
      expect(entries.map((e) => [e.assignee, e.members])).toEqual([[null, null]])
    }
  })

  it('change from all to some, which the history says once, and not when it is taken back', async () => {
    const { ctx, inIt, bea, cy } = await setup()
    const { meetingId: id } = await createMeeting(inIt, weekly)
    const change = (members: unknown) =>
      ok<MeetingSeries>(inIt, 'PATCH', `/meetings/${id}`, { members })
    const history = async () =>
      (
        await ctx.db.execute(sql`
          select payload from events where object_id = ${id} and type = 'field_changed'`)
      ).rows.map((r) => r.payload)
    expect((await change([bea.id, cy.id])).members).toMatchObject({ wholeTeam: false })
    await change([cy.id, bea.id, bea.id])
    expect(await kept(ctx)).toEqual({ [id]: only(bea, cy) })
    expect(await history()).toEqual([
      { field: 'members', from: 'team', to: [bea.id, cy.id].sort() },
    ])
    expect((await change('team')).members).toMatchObject({ wholeTeam: true })
    expect(await kept(ctx)).toEqual({ [id]: WHOLE })
    expect(await history()).toEqual([])
  })

  it('are found by their names in the list', async () => {
    const { inIt, bea } = await setup()
    await createMeeting(inIt, { ...weekly, members: [bea.id] as never })
    const total = async (q: string) =>
      (await ok<{ total: number }>(inIt, 'GET', `/meetings?view=all&q=${q}`)).total
    expect([await total('bea'), await total('cy')]).toEqual([1, 0])
  })

  it('are asked for in a team only', async () => {
    const { ctx, team, inIt } = await setup()
    const { workspaceId: home } = await ok<{ workspaceId: WorkspaceId }>(ctx, 'GET', '/auth/me')
    const sent = vi.spyOn(Query.prototype, 'submit')
    const asksWho = async (who: Harness, workspaceId: WorkspaceId, isTeam: boolean) => {
      const { meetingId } = await createMeeting(who, weekly)
      sent.mockClear()
      await getMeeting(ctx.db, { workspaceId, isTeam }, meetingId)
      const texts = sent.mock.contexts.map((query) => (query as unknown as { text: string }).text)
      expect(texts.length).toBeGreaterThan(0)
      return texts.some((text) => /workspace_members|from workspaces/.test(text))
    }
    try {
      expect([await asksWho(ctx, home, false), await asksWho(inIt, team, true)]).toEqual([
        false,
        true,
      ])
    } finally {
      sent.mockRestore()
    }
  })
})

describe('what is refused', () => {
  const routes = (id: string): [method: 'POST' | 'PATCH', url: string, body: object][] => [
    ['POST', '/meetings', { ...weekly, durationMinutes: 30 }],
    ['PATCH', `/meetings/${id}`, {}],
    ['POST', `/meetings/${id}/successors`, { from: SPLIT }],
  ]

  it('is people in a team, and somebody who is not in it', async () => {
    const { ctx, inIt, bea } = await setup()
    const outside = await secondUser(ctx, 'outside@example.com')
    const { id: stranger } = await ok<{ id: string }>(outside, 'GET', '/auth/me')
    const { meetingId } = await createMeeting(inIt, weekly)
    const before = await kept(ctx)
    for (const [method, url, body] of routes(meetingId)) {
      for (const who of [{ attendeeIds: [] }, { members: [bea.id, stranger] }]) {
        const res = await send(inIt, method, url, { ...body, ...who })
        expect(res.statusCode, `${method} ${url} ${res.body}`).toBe(422)
      }
    }
    expect(await kept(ctx)).toEqual(before)
  })

  it('is members in a private workspace, which has none', async () => {
    const { ctx, ada } = await setup()
    const lena = await createPerson(ctx, { name: 'Lena Fischer' })
    const made = await createMeeting(ctx, { ...weekly, attendeeIds: [lena.id] })
    expect(made).toMatchObject({ members: null, attendees: [{ name: 'Lena Fischer' }] })
    const before = await kept(ctx)
    for (const [method, url, body] of routes(made.meetingId)) {
      for (const members of ['team', [ada.id]]) {
        const res = await send(ctx, method, url, { ...body, members })
        expect(res.statusCode, `${method} ${url} ${res.body}`).toBe(422)
      }
    }
    expect(await kept(ctx)).toEqual(before)
    expect((await series(ctx, made.meetingId)).members).toBeNull()
  })
})

describe.each(['the whole team', 'single members'])('a series of %s', (which) => {
  async function made() {
    const at = await setup()
    const isWhole = which === 'the whole team'
    const members = isWhole ? 'team' : [at.ada.id, at.bea.id]
    const { meetingId: id } = await createMeeting(at.inIt, { ...weekly, members } as never)
    const who = isWhole ? WHOLE : only(at.ada, at.bea)
    expect(await kept(at.ctx)).toEqual({ [id]: who })
    return { ...at, id, who }
  }

  it('has the same when one date is moved, deleted and brought back', async () => {
    const { ctx, inIt, id, who } = await made()
    await ok(inIt, 'PATCH', `/meetings/${id}/occurrences/${SECOND}`, {
      startsLocal: '2026-12-16T11:00',
    })
    expect(await kept(ctx)).toEqual({ [id]: who })
    await ok(inIt, 'DELETE', `/meetings/${id}/occurrences/${SECOND}`)
    expect(await kept(ctx)).toEqual({ [id]: who })
    await ok(inIt, 'POST', `/meetings/${id}/occurrences/${SECOND}/restore`)
    expect(await kept(ctx)).toEqual({ [id]: who })
  })

  it('has the same when every date changes, and when that is undone', async () => {
    const { ctx, inIt, id, who } = await made()
    const { change } = await ok(inIt, 'PATCH', `/meetings/${id}`, {
      startsLocal: '2026-12-09T10:00',
      at: FIRST,
    })
    expect(await kept(ctx)).toEqual({ [id]: who })
    await ok(inIt, 'POST', `/meetings/${id}/undo`, { change })
    expect(await kept(ctx)).toEqual({ [id]: who })
  })

  it('has the same in both parts of a split, and when they are one again', async () => {
    const { ctx, inIt, id, who } = await made()
    const later = await split(inIt, id, { startsLocal: '2027-01-06T10:00' })
    expect(await kept(ctx)).toEqual({ [id]: who, [later.meetingId]: who })
    await ok(inIt, 'POST', `/meetings/${later.meetingId}/rejoin`)
    expect(await kept(ctx)).toEqual({ [id]: who })
  })

  it('keeps its own where a split is for others, and when they are one again', async () => {
    const { ctx, inIt, id, who, cy } = await made()
    const later = await split(inIt, id, { members: [cy.id] })
    expect(later.members?.people.map((p) => p.name)).toEqual(['Cy'])
    expect(await kept(ctx)).toEqual({ [id]: who, [later.meetingId]: only(cy) })
    await ok(inIt, 'POST', `/meetings/${later.meetingId}/rejoin`)
    expect(await kept(ctx)).toEqual({ [id]: who })
  })

  it('has the same after its parts, one part and its end were deleted and restored', async () => {
    const { ctx, inIt, id, who, cy } = await made()
    const { meetingId: later } = await split(inIt, id, { members: [cy.id] })
    const before = { [id]: who, [later]: only(cy) }
    const takes: [url: string, left: object][] = [
      [`/meetings/${id}?parts=all`, {}],
      [`/meetings/${id}`, { [later]: only(cy) }],
      [`/meetings/${later}`, { [id]: who }],
      [`/meetings/${id}/occurrences?from=${SECOND}`, { [id]: who }],
      [`/meetings/${later}/occurrences?from=${LATER}`, before],
    ]
    for (const [url, left] of takes) {
      const deletion = await remove(inIt, url)
      expect(await kept(ctx), url).toEqual(left)
      await restore(inIt, deletion)
      expect(await kept(ctx), url).toEqual(before)
    }
  })

  it('does not take back a member who left while it was deleted', async () => {
    const { ctx, team, inIt, id, bea, ada } = await made()
    const deletion = await remove(inIt, `/meetings/${id}`)
    await removeMember(ctx, team, bea.ctx)
    await restore(inIt, deletion)
    expect(await kept(ctx)).toEqual({ [id]: which === 'the whole team' ? WHOLE : only(ada) })
    expect(await names(inIt, id)).not.toContain('Bea')
    await addMember(ctx, team, bea.ctx)
    expect((await names(inIt, id))?.includes('Bea')).toBe(which === 'the whole team')
  })
})

describe('a member who leaves at the same moment', () => {
  const leave = (team: WorkspaceId, who: Person) => (tx: Tx) =>
    tx.execute(sql`
      delete from workspace_members where workspace_id = ${team} and user_id = ${who.id}`)

  it('is not in the part that a split makes', async () => {
    const { ctx, team, inIt, ada, bea } = await setup()
    const { meetingId: id } = await createMeeting(inIt, {
      ...weekly,
      members: [ada.id, bea.id] as never,
    })
    const res = await expectBlockedWhile(ctx, leave(team, bea), () =>
      send(inIt, 'POST', `/meetings/${id}/successors`, { from: SPLIT, title: 'Later' }),
    )
    expect(res.statusCode, res.body).toBe(201)
    expect(await kept(ctx)).toEqual({ [id]: only(ada), [res.json().meetingId]: only(ada) })
  })

  it('does not come back with a meeting that is restored', async () => {
    const { ctx, team, inIt, ada, bea } = await setup()
    const { meetingId: id } = await createMeeting(inIt, {
      ...weekly,
      members: [ada.id, bea.id] as never,
    })
    const deletion = await remove(inIt, `/meetings/${id}`)
    const res = await expectBlockedWhile(ctx, leave(team, bea), () =>
      send(inIt, 'POST', `/deletions/${deletion}/restore`),
    )
    expect(res.statusCode, res.body).toBe(200)
    expect(await kept(ctx)).toEqual({ [id]: only(ada) })
  })

  it('cannot be chosen', async () => {
    const { ctx, team, inIt, bea } = await setup()
    const { meetingId: id } = await createMeeting(inIt, weekly)
    const res = await expectBlockedWhile(ctx, leave(team, bea), () =>
      send(inIt, 'PATCH', `/meetings/${id}`, { members: [bea.id] }),
    )
    expect(res.statusCode, res.body).toBe(422)
    expect(await kept(ctx)).toEqual({ [id]: WHOLE })
  })
})

describe('a meeting at a time in London', () => {
  it('is on the day it has for each reader', async () => {
    const { inIt, join } = await setup()
    const vancouver = await join('Vic', 'America/Vancouver')
    // In summer, when every version of the zones has it eight hours earlier there.
    for (const [title, time] of [
      ['At nine', '09:00'],
      ['At seven', '07:00'],
    ] as const) {
      await createMeeting(inIt, {
        title,
        startsLocal: `2027-07-06T${time}`,
        timeZone: 'Europe/London',
      })
    }
    const days = async (who: Harness) =>
      (
        await ok<{ entries: CalendarEntry[] }>(
          who,
          'GET',
          '/meetings?view=calendar&from=2027-07-01&to=2027-07-31',
        )
      ).entries.map((e) => [e.title, e.day, e.type === 'meeting' && e.startsAt])
    const [seven, nine] = ['2027-07-06T06:00:00.000Z', '2027-07-06T08:00:00.000Z']
    expect(await days(inIt)).toEqual([
      ['At seven', '2027-07-06', seven],
      ['At nine', '2027-07-06', nine],
    ])
    // One in the morning there, and eleven the evening before.
    expect(await days(vancouver.ctx)).toEqual([
      ['At seven', '2027-07-05', seven],
      ['At nine', '2027-07-06', nine],
    ])
    const one = '/meetings?from=2027-07-06&to=2027-07-06'
    const { meetings: there } = await ok<{ meetings: MeetingOccurrence[] }>(
      vancouver.ctx,
      'GET',
      one,
    )
    expect(there.map((m) => m.title)).toEqual(['At nine'])
  })
})
