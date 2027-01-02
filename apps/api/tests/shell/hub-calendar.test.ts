import type { CalendarEntry, MeetingOccurrence, MyWork, TaskId, WorkspaceId } from '@ctws/contracts'
import { describe, expect, it, onTestFinished } from 'vitest'
import { createMeeting, createTask } from '../helpers/builders'
import { ok, remove, restore } from '../helpers/deletions'
import { hubWorld, type HubWorld } from '../helpers/hub'
import { removeMember } from '../helpers/teams'

/** The calendar, the reminders and the finished work of a person, out of all his workspaces. */
const NOW = new Date('2026-10-22T09:00:00Z')
const TODAY = '2026-10-22'
const MINUTE = 60_000

let now = NOW
const later = (minutes: number) => (now = new Date(now.getTime() + minutes * MINUTE))
type Person = HubWorld['ada']
let world: HubWorld
const start = async (opts: Partial<Parameters<typeof hubWorld>[0]> = {}) => {
  now = NOW
  world = await hubWorld({ clock: () => now, ...opts })
  onTestFinished(world.root.stop)
  return world
}
const listening = () => {
  const heard = world.wire()
  onTestFinished(heard.stop)
  return heard
}

type At = { workspaceId: WorkspaceId }
type Calendar = { tasks: (CalendarEntry & At)[]; meetings: (CalendarEntry & At)[] }
const calendarOf = (who: Person, from = '2026-10-19', to = '2026-10-31') =>
  ok<Calendar>(who.at, 'GET', `/hub/calendar?from=${from}&to=${to}`)
const meetingsOf = async (who: Person, from?: string, to?: string) =>
  (await calendarOf(who, from, to)).meetings.map((m) => `${m.day} ${m.title}`)

describe('the calendar', () => {
  it('has the private tasks and those of a team with his name, by their days', async () => {
    const { ada, bo, cy, teams, task } = await start()
    const dated = { scheduledOn: '2026-10-25', dueAt: '2026-10-28T12:00:00Z' }
    await task(ada, undefined, 'mine', dated)
    await task(cy, undefined, 'private of Cy', dated)
    await task(ada, teams[0], 'Ada', { ...dated, assigneeId: ada.id })
    await task(ada, teams[0], 'Bo', { ...dated, assigneeId: bo.id })
    await task(ada, teams[0], 'nobody', dated)
    await task(ada, teams[1], 'Ada, sooner', { assigneeId: ada.id, scheduledOn: '2026-10-24' })
    const heard = listening()
    const { tasks } = await calendarOf(ada)
    expect(tasks.map((t) => [t.day, t.kind, t.title, t.workspaceId])).toEqual([
      ['2026-10-24', 'planned', 'Ada, sooner', teams[1]],
      ['2026-10-25', 'planned', 'mine', ada.home],
      ['2026-10-25', 'planned', 'Ada', teams[0]],
      ['2026-10-28', 'due', 'mine', ada.home],
      ['2026-10-28', 'due', 'Ada', teams[0]],
    ])
    expect(heard.two()).toEqual([])
  })

  it('has the meetings for the whole team and those with him in them', async () => {
    const { root, ada, bo, at, teams } = await start()
    const team = at(ada, teams[0])
    const on = (title: string, hour: number, members?: 'team' | string[]) =>
      createMeeting(members ? team : ada.at, {
        title,
        startsLocal: `2026-10-26T${hour}:00`,
        ...(members && { members: members as never }),
      })
    await on('mine', 12)
    await on('whole team', 10, 'team')
    await on('of Ada', 11, [ada.id])
    await on('of both', 13, [ada.id, bo.id])
    await on('of Bo', 14, [bo.id])
    const heard = listening()
    const days = (...names: string[]) => names.map((name) => `2026-10-26 ${name}`)
    expect(await meetingsOf(ada)).toEqual(days('whole team', 'of Ada', 'mine', 'of both'))
    expect(await meetingsOf(bo)).toEqual(days('whole team', 'of both', 'of Bo'))
    const entry = (await calendarOf(bo)).meetings[1]!
    expect(entry).toMatchObject({ workspaceId: teams[0], type: 'meeting' })
    expect(entry.members?.map((m) => m.name)).toEqual(['Ada', 'Bo'])
    expect(heard.two()).toEqual([])

    // A list of which everybody has left is for nobody, and not for the whole team.
    await removeMember(root, teams[0], bo.at)
    expect(await meetingsOf(ada)).toEqual(days('whole team', 'of Ada', 'mine', 'of both'))
    expect(await meetingsOf(bo)).toEqual([])
  })

  it('puts a meeting on the day it is where the reader is', async () => {
    const { ada, bo, at, teams } = await start({
      timezone: 'Europe/London',
      zoneOfBo: 'America/Toronto',
    })
    const late = { timeZone: 'Europe/London', members: 'team' as const }
    await createMeeting(at(ada, teams[0]), {
      ...late,
      title: 'late',
      startsLocal: '2026-10-26T23:30',
    })
    await createMeeting(at(ada, teams[0]), {
      ...late,
      title: 'early',
      startsLocal: '2026-10-27T02:00',
    })
    const one = ['2026-10-26', '2026-10-26'] as const
    expect(await meetingsOf(ada, ...one)).toEqual(['2026-10-26 late'])
    expect(await meetingsOf(bo, ...one)).toEqual(['2026-10-26 late', '2026-10-26 early'])
  })

  it('has a date of a series where it was moved to, and not one that is cancelled', async () => {
    const { ada, at, teams } = await start()
    const team = at(ada, teams[0])
    const { meetingId } = await createMeeting(team, {
      title: 'weekly',
      startsLocal: '2026-10-05T09:00',
      rrule: 'FREQ=WEEKLY;BYDAY=MO',
      members: 'team',
    })
    const occurrence = (day: string) => `/meetings/${meetingId}/occurrences/${day}T09:00`
    await ok<MeetingOccurrence>(team, 'PATCH', occurrence('2026-11-30'), {
      startsLocal: '2026-10-21T15:00',
    })
    await ok(team, 'DELETE', occurrence('2026-10-26'))
    const entries = (await calendarOf(ada)).meetings
    expect(entries.map((m) => [m.day, m.recurrenceId, m.startsAt])).toEqual([
      ['2026-10-19', '2026-10-19T09:00', '2026-10-19T09:00:00.000Z'],
      ['2026-10-21', '2026-11-30T09:00', '2026-10-21T15:00:00.000Z'],
    ])
  })

  it('is, for who is in no team, what the pages of his own workspace say', async () => {
    const { cy, task } = await start()
    for (const title of ['b', 'a', 'c']) {
      await task(cy, undefined, title, { scheduledOn: TODAY, dueAt: '2026-10-24T12:00:00Z' })
      await createMeeting(cy.at, { title, startsLocal: '2026-10-23T09:00' })
    }
    const window = `view=calendar&from=2026-10-19&to=2026-10-31`
    const own = async (module: string) =>
      (await ok<{ entries: object[] }>(cy.at, 'GET', `/${module}?${window}`)).entries.map((e) => ({
        ...e,
        workspaceId: cy.home,
      }))
    expect(await calendarOf(cy)).toEqual({
      tasks: await own('tasks'),
      meetings: await own('meetings'),
    })
  })
})

describe('the reminders', () => {
  type Reminder = At & { object: { id: string; title: string }; onDay: string; why: string | null }
  const remindersOf = async (who: Person) =>
    (await ok<{ reminders: Reminder[] }>(who.at, 'GET', '/hub/reminders')).reminders
  const remind = (who: Person, team: WorkspaceId | undefined, id: string, onDay: string) =>
    ok(world.at(who, team), 'PUT', `/reminders/task/${id}`, { onDay, why: `why ${onDay}` })

  it('are his own of each workspace, by their days, and go with the thing', async () => {
    const { ada, bo, at, teams, task } = await start()
    const mine = await task(ada, undefined, 'mine')
    const shared = await task(ada, teams[0], 'shared')
    const other = await task(ada, teams[1], 'other')
    await remind(ada, undefined, mine, '2026-10-24')
    await remind(ada, teams[0], shared, TODAY)
    await remind(bo, teams[0], shared, '2026-10-23')
    await remind(ada, teams[1], other, '2026-10-30')
    const heard = listening()
    const said = async (who: Person) =>
      (await remindersOf(who)).map((r) => [r.object.title, r.onDay, r.why, r.workspaceId])
    const all = [
      ['shared', TODAY, `why ${TODAY}`, teams[0]],
      ['mine', '2026-10-24', 'why 2026-10-24', ada.home],
      ['other', '2026-10-30', 'why 2026-10-30', teams[1]],
    ]
    expect(await said(ada)).toEqual(all)
    expect(await said(bo)).toEqual([['shared', '2026-10-23', 'why 2026-10-23', teams[0]]])
    expect(heard.two()).toEqual([])
    const deletion = await remove(at(ada, teams[0]), `/tasks/${shared}`)
    expect(await said(ada)).toEqual(all.slice(1))
    expect(await said(bo)).toEqual([])
    await restore(at(ada, teams[0]), deletion)
    expect(await said(ada)).toEqual(all)
  })

  it('are, for who is in no team, those of his own workspace', async () => {
    const { cy, task } = await start()
    for (const title of ['b', 'a', 'c']) {
      later(1)
      await remind(cy, undefined, await task(cy, undefined, title), TODAY)
    }
    const { reminders } = await ok(cy.at, 'GET', '/reminders?view=list')
    expect(reminders).toHaveLength(3)
    expect(await remindersOf(cy)).toEqual(
      (reminders as object[]).map((r) => ({ ...r, workspaceId: cy.home })),
    )
  })
})

describe('the work of a person in his teams', () => {
  type Lists = { [List in keyof MyWork]: (MyWork[List][number] & At)[] }
  const workOf = (who: Person, from = TODAY, to = from) =>
    ok<Lists>(who.at, 'GET', `/hub/finished?from=${from}&to=${to}`)
  const listsOf = async (who: Person, from?: string, to?: string) => {
    const work = await workOf(who, from, to)
    const names = (rows: { title: string }[]) => rows.map((r) => r.title)
    return {
      finished: names(work.finished),
      started: names(work.started),
      dropped: names(work.dropped),
      moved: names(work.moved),
    }
  }
  const NOTHING = { finished: [], started: [], dropped: [], moved: [] }
  const set = (who: Person, id: TaskId, status: string, team = world.teams[0]) =>
    ok(world.at(who, team), 'PATCH', `/tasks/${id}`, { status })

  it('is of who did it, not of whose task it is', async () => {
    const { ada, bo, teams, task } = await start()
    const mine = await task(ada, undefined, 'private')
    await ok(ada.at, 'PATCH', `/tasks/${mine}`, { status: 'done' })
    const ofBo = { assigneeId: bo.id }
    const done = await task(ada, teams[0], 'done', ofBo)
    const begun = await task(ada, teams[0], 'begun', ofBo)
    const dropped = await task(ada, teams[1], 'dropped', ofBo)
    later(5)
    await set(ada, done, 'done')
    await set(ada, begun, 'in_progress')
    await set(ada, dropped, 'cancelled', teams[1])
    const heard = listening()
    expect(await workOf(ada)).toEqual({
      finished: [
        {
          workspaceId: teams[0],
          id: done,
          title: 'done',
          projectId: expect.any(String),
          projectName: 'Project',
          parent: null,
          parentClosed: false,
          at: '2026-10-22T09:05:00.000000Z',
          day: TODAY,
        },
      ],
      started: [expect.objectContaining({ title: 'begun', workspaceId: teams[0] })],
      dropped: [expect.objectContaining({ title: 'dropped', workspaceId: teams[1] })],
      moved: [
        expect.objectContaining({
          title: 'begun',
          fromStatus: 'todo',
          status: 'in_progress',
          stage: null,
        }),
      ],
    })
    expect(await listsOf(bo)).toEqual(NOTHING)
    expect(heard.two()).toEqual([])
  })

  it('goes by how the day left a task, also where another changed it', async () => {
    const { ada, bo, teams, task } = await start()
    const again = await task(ada, teams[0], 'done again by Bo')
    const open = await task(ada, teams[0], 'reopened by Bo')
    const kept = await task(ada, teams[0], 'reopened the day after')
    later(5)
    for (const id of [again, open, kept]) await set(ada, id, 'done')
    later(5)
    for (const id of [again, open]) await set(bo, id, 'todo')
    later(5)
    await set(bo, again, 'done')
    later(24 * 60)
    await set(bo, kept, 'todo')
    expect(await listsOf(ada)).toEqual({ ...NOTHING, finished: ['reopened the day after'] })
    expect(await listsOf(bo)).toEqual({ ...NOTHING, finished: ['done again by Bo'] })
    // Over both days it was left open, and by Bo.
    expect(await listsOf(ada, TODAY, '2026-10-23')).toEqual(NOTHING)
  })

  it('does not count one that he took back, nor a parent that its subtasks closed', async () => {
    const { ada, at, teams, task } = await start()
    const back = await task(ada, teams[0], 'taken back')
    const parent = await task(ada, teams[0], 'parent')
    const { projectId } = await ok(at(ada, teams[0]), 'GET', `/tasks/${parent}`)
    const child = await createTask(at(ada, teams[0]), projectId, 'child', parent)
    later(5)
    await set(ada, back, 'done')
    await set(ada, back, 'todo')
    await set(ada, child, 'done')
    const { finished, ...rest } = await workOf(ada)
    expect(finished.map((t) => [t.title, t.parent, t.parentClosed])).toEqual([
      ['child', { id: parent, title: 'parent' }, true],
    ])
    expect(rest).toEqual({ started: [], dropped: [], moved: [] })
  })

  it('is on the day it was where the reader is', async () => {
    const { ada, bo, teams, task } = await start({ zoneOfBo: 'America/Vancouver' })
    const id = await task(ada, teams[0], 'done')
    now = new Date('2026-10-23T05:00:00Z')
    await set(bo, id, 'done')
    expect((await workOf(bo)).finished.map((t) => t.day)).toEqual([TODAY])
    expect((await workOf(bo, '2026-10-23')).finished).toEqual([])
  })

  it('is gone with a task that is deleted, and with his place in the team', async () => {
    const { root, ada, bo, at, teams, task } = await start()
    const ids = [await task(ada, teams[0], 'one'), await task(ada, teams[0], 'two')]
    later(5)
    for (const id of ids) await set(bo, id, 'done')
    await remove(at(ada, teams[0]), `/tasks/${ids[0]}`)
    expect((await listsOf(bo)).finished).toEqual(['two'])
    await removeMember(root, teams[0], bo.at)
    expect(await listsOf(bo)).toEqual(NOTHING)
  })

  it('is counted in each week, from the first in which he finished something', async () => {
    const { ada, bo, teams, task } = await start()
    const ids = []
    for (const title of ['one', 'two', 'three']) ids.push(await task(ada, teams[0], title))
    const mine = await task(bo, undefined, 'mine')
    later(5)
    await set(ada, ids[0]!, 'done')
    now = new Date('2026-10-28T09:00:00Z')
    await set(bo, ids[1]!, 'done')
    now = new Date('2026-11-11T09:00:00Z')
    await set(bo, ids[2]!, 'done')
    await ok(bo.at, 'PATCH', `/tasks/${mine}`, { status: 'done' })
    const heard = listening()
    const { weeks } = await ok<{ weeks: (At & { from: string; finished: number })[] }>(
      bo.at,
      'GET',
      '/hub/weeks',
    )
    const of = (id: WorkspaceId) =>
      weeks.filter((w) => w.workspaceId === id).map((w) => [w.from, w.finished])
    expect(of(teams[0])).toEqual([
      ['2026-11-09', 1],
      ['2026-11-02', 0],
      ['2026-10-26', 1],
    ])
    expect(of(teams[1])).toEqual([])
    const own = await ok(bo.at, 'GET', '/tasks?view=review-weeks')
    expect(weeks.filter((w) => w.workspaceId === bo.home)).toEqual(
      (own.weeks as object[]).map((w) => ({ ...w, workspaceId: bo.home })),
    )
    expect(heard.two()).toEqual([])
  })
})
