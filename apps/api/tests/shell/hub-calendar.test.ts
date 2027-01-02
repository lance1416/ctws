import type {
  CalendarEntry,
  MeetingOccurrence,
  hubReviewResponse,
  MyWork,
  TaskId,
  WorkspaceId,
} from '@ctws/contracts'
import { describe, expect, it, onTestFinished } from 'vitest'
import type { z } from 'zod'
import { createMeeting, createProject, createTask } from '../helpers/builders'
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

const set = (who: Person, id: TaskId, status: string, team = world.teams[0]) =>
  ok(world.at(who, team), 'PATCH', `/tasks/${id}`, { status })

/** The two stages that the project is given. */
const stagesIn = async (at: Person['at'], project: string) => {
  const named = [{ name: 'First stage' }, { name: 'Second stage' }]
  const { stages } = await ok(at, 'PUT', `/projects/${project}/stages`, { stages: named })
  return stages as { id: string; name: string }[]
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

  it('has what he started, also when another finished it, and the stage that he gave', async () => {
    const { ada, bo, at, teams, task } = await start()
    const begun = await task(ada, teams[0], 'begun')
    const staged = await task(ada, teams[0], 'staged')
    const { projectId } = await ok(at(ada, teams[0]), 'GET', `/tasks/${staged}`)
    const stages = await stagesIn(at(ada, teams[0]), projectId)
    later(5)
    await set(bo, begun, 'in_progress')
    await ok(at(bo, teams[0]), 'PATCH', `/tasks/${staged}`, { stageId: stages[0]!.id })
    later(5)
    await set(ada, begun, 'done')
    const his = await workOf(bo)
    expect(his.started.map((t) => t.title)).toEqual(['begun'])
    expect(his.finished).toEqual([])
    expect(his.moved).toEqual([
      expect.objectContaining({
        title: 'staged',
        status: 'todo',
        fromStatus: null,
        stage: { from: null, to: stages[0]!.name },
      }),
    ])
    expect(await listsOf(ada)).toEqual({ ...NOTHING, finished: ['begun'] })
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
  it('puts a finish on the edge of a week in the week of the reader', async () => {
    const { ada, bo, teams, task } = await start({ zoneOfBo: 'America/Vancouver' })
    const ids = [await task(ada, teams[0], 'of Ada'), await task(ada, teams[0], 'of Bo')]
    // Monday in UTC, and still Sunday in Vancouver.
    now = new Date('2026-11-02T05:00:00Z')
    await set(ada, ids[0]!, 'done')
    await set(bo, ids[1]!, 'done')
    const weeksOf = async (who: Person) =>
      (await ok(who.at, 'GET', '/hub/weeks')).weeks
        .filter((w: At) => w.workspaceId === teams[0])
        .map((w: { from: string; finished: number }) => [w.from, w.finished])
    expect(await weeksOf(ada)).toEqual([['2026-11-02', 1]])
    expect(await weeksOf(bo)).toEqual([['2026-10-26', 1]])
  })
})

describe('the review of a week', () => {
  const WEEK = { from: '2026-10-19', to: '2026-10-25' }
  const reviewOf = (who: Person, { from, to } = WEEK) =>
    ok<HubReview>(who.at, 'GET', `/hub/review?from=${from}&to=${to}`)
  type HubReview = z.infer<typeof hubReviewResponse>

  it('says of each project of his teams whether anybody moved it, and what he finished', async () => {
    const { ada, bo, at, teams, task } = await start()
    const team = at(ada, teams[0])
    const made = (name: string) => createProject(team, name)
    const [still, staged, byBo, archived] = [
      await made('Still'),
      await made('Staged'),
      await made('By Bo'),
      await made('Archived'),
    ]
    await createTask(team, still, 'made this week')
    const inStage = await createTask(team, staged, 'in a stage')
    const ofBo = await createTask(team, byBo, 'of Bo')
    const gone = await createTask(team, archived, 'in the archived')
    const mine = await task(ada, teams[1], 'mine')
    later(5)
    const stages = await stagesIn(team, staged)
    await ok(team, 'PATCH', `/tasks/${inStage}`, { stageId: stages[0]!.id })
    for (const id of [ofBo, gone])
      await ok(at(bo, teams[0]), 'PATCH', `/tasks/${id}`, { status: 'done' })
    await ok(at(ada, teams[1]), 'PATCH', `/tasks/${mine}`, { status: 'done' })
    await ok(team, 'PATCH', `/projects/${archived}`, { archived: true })
    const heard = listening()
    const said = async (who: Person, week = WEEK) =>
      (await reviewOf(who, week)).projects
        .filter((p) => !p.isInbox)
        .map((p) => [p.name, p.moved, p.finished])
    // A stage is no movement of a project, as in the review of the private ones.
    expect(await said(ada)).toEqual([
      ['Still', false, 0],
      ['Staged', false, 0],
      ['By Bo', true, 0],
      ['Project', true, 1],
    ])
    expect(await said(bo)).toEqual([
      ['Still', false, 0],
      ['Staged', false, 0],
      ['By Bo', true, 1],
      ['Project', true, 0],
    ])
    const none = (await said(ada, { from: '2026-10-12', to: '2026-10-18' })).map(([, ...p]) => p)
    expect(none).toEqual([0, 0, 0, 0].map((n) => [false, n]))
    const { projects } = await reviewOf(ada)
    const own = (await ok(team, 'GET', '/projects')).projects.find(
      (p: { id: string }) => p.id === byBo,
    )
    expect(projects.find((p) => p.id === byBo)).toMatchObject({
      workspaceId: teams[0],
      initials: own.initials,
      color: own.color,
    })
    expect(projects.filter((p) => p.isInbox)).toHaveLength(2)
    // What he did in the archived one stands in the list of what he finished.
    const { finished } = await ok(bo.at, 'GET', `/hub/finished?from=${WEEK.from}&to=${WEEK.to}`)
    expect(finished.map((t: { title: string }) => t.title).sort()).toEqual([
      'in the archived',
      'of Bo',
    ])
    expect(heard.two()).toEqual([])
  })

  it('says what is open in a project now, and for how long it is quiet, as its team says it', async () => {
    const { ada, at, teams, task } = await start()
    const team = at(ada, teams[0])
    const ids = [await task(ada, teams[0], 'one'), await task(ada, teams[0], 'two')]
    await createProject(team, 'Empty')
    await set(ada, ids[0]!, 'done')
    later(3 * 24 * 60)
    const said = (await reviewOf(ada)).projects.filter(
      (p) => p.workspaceId === teams[0] && !p.isInbox,
    )
    expect(said.map((p) => [p.name, p.remaining, p.quietDays])).toEqual([
      ['Project', 1, 3],
      ['Empty', 0, null],
    ])
    const own = await ok(team, 'GET', '/tasks?view=movement')
    for (const { id, remaining, quietDays } of said)
      expect(own.projects).toContainEqual(
        expect.objectContaining({ projectId: id, remaining, quietDays }),
      )
  })

  it('goes by the week of the reader at its edge', async () => {
    const { ada, bo, at, teams, task } = await start({ zoneOfBo: 'America/Vancouver' })
    const ids = [await task(ada, teams[0], 'of Ada'), await task(ada, teams[0], 'of Bo')]
    // 05:00 on Monday in UTC is still Sunday in Vancouver.
    await createMeeting(at(ada, teams[0]), {
      title: 'held',
      startsLocal: '2026-10-26T05:00',
      timeZone: 'UTC',
      members: 'team',
    })
    now = new Date('2026-10-26T05:30:00Z')
    await set(ada, ids[0]!, 'done')
    await set(bo, ids[1]!, 'done')
    const said = async (who: Person, week: typeof WEEK) => {
      const { projects, meetingsHeld } = await reviewOf(who, week)
      return [projects.find((p) => p.name === 'Project')!.finished, meetingsHeld]
    }
    const next = { from: '2026-10-26', to: '2026-11-01' }
    expect([await said(ada, WEEK), await said(ada, next)]).toEqual([
      [0, 0],
      [1, 1],
    ])
    expect([await said(bo, WEEK), await said(bo, next)]).toEqual([
      [1, 1],
      [0, 0],
    ])
  })

  it('has each stage he gave, newest first, of a task finished since too', async () => {
    const { ada, bo, at, teams } = await start()
    const team = at(ada, teams[0])
    const project = await createProject(team, 'Staged')
    const [one, two] = await stagesIn(team, project)
    const id = await createTask(team, project, 'task')
    const give = (who: Person, stageId: string) =>
      ok(at(who, teams[0]), 'PATCH', `/tasks/${id}`, { stageId })
    later(5)
    await give(ada, one!.id)
    later(5)
    await give(bo, two!.id)
    later(5)
    await give(ada, one!.id)
    later(5)
    await ok(team, 'PATCH', `/tasks/${id}`, { status: 'done' })
    const moved = (await reviewOf(ada)).stagesMoved
    expect(moved.map((s) => [s.title, s.to, s.at, s.workspaceId])).toEqual([
      ['task', one!.name, '2026-10-22T09:15:00.000000Z', teams[0]],
      ['task', one!.name, '2026-10-22T09:05:00.000000Z', teams[0]],
    ])
    expect((await reviewOf(bo)).stagesMoved.map((s) => s.to)).toEqual([two!.name])
  })

  it('counts the meetings he takes part in that have begun, and those with notes', async () => {
    const { ada, bo, at, teams } = await start()
    const team = at(ada, teams[0])
    const meet = async (title: string, startsLocal: string, members: 'team' | string[]) => {
      const { meetingId } = await createMeeting(team, {
        title,
        startsLocal,
        members: members as never,
      })
      const anchor = { type: 'meeting', id: meetingId, occurrenceId: startsLocal }
      for (const body of ['One.', 'Two.']) await ok(team, 'POST', '/notes', { body, anchor })
    }
    await meet('whole team', '2026-10-20T09:00', 'team')
    await meet('of Bo', '2026-10-21T09:00', [bo.id])
    await meet('later today', '2026-10-22T15:00', 'team')
    await createMeeting(team, {
      title: 'without notes',
      startsLocal: '2026-10-22T08:00',
      members: 'team',
    })
    // A private one is of his own workspace, which counts it itself.
    await createMeeting(ada.at, { title: 'mine', startsLocal: '2026-10-20T09:00' })
    const counts = async (who: Person) => {
      const { meetingsHeld, meetingsWithNotes } = await reviewOf(who)
      return [meetingsHeld, meetingsWithNotes]
    }
    expect(await counts(ada)).toEqual([2, 1])
    expect(await counts(bo)).toEqual([3, 2])
  })
})
