import { createHash, randomUUID } from 'node:crypto'
import { circleId, noteFolderId, type WorkspaceId } from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import type { ObjectStore } from '../../src/platform/storage'
import { noteFolders } from '../../src/modules/notes/tables'
import { newId } from '../../src/platform/db/ids'
import { workspaceMembers, workspaces } from '../../src/shell/auth/tables'
import { migrationReports } from '../../src/shell/migration'
import {
  addressOf,
  backOf,
  CANCELLED,
  FIRST,
  HELD,
  type Ids,
  itemOf,
  LATER,
  linkOf,
  pictureOf,
  sentenceOf,
  SERIES_FIRST,
  TODAY,
} from './asks'
import {
  createMeeting,
  createOrganisation,
  createPerson,
  createProject,
  createReading,
  createTask,
} from './builders'
import { ok, remove } from './deletions'
import { type Harness, secondUser } from './harness'

/** A store that keeps files for as long as the test runs; `kept` is what it has. */
export function memoryStore() {
  const kept = new Map<string, { body: Buffer; contentType: string }>()
  const store: ObjectStore = {
    put: async (key, body, contentType) => void kept.set(key, { body, contentType }),
    get: async (key) => kept.get(key) ?? null,
    remove: async (key) => void kept.delete(key),
    probe: async () => 'ready',
  }
  return { store, kept }
}

/** Another colour for each text. */
const colourOf = (mark: string) => `#${createHash('sha256').update(mark).digest('hex').slice(0, 6)}`

/** Sets the photo of the account or of a person, by its address, and answers its id. */
export async function setPhoto(ctx: Harness, url: string, mark: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'PUT',
    url: `/api/v1${url}?x=0&y=0&size=64`,
    headers: { ...ctx.authed, 'content-type': 'application/octet-stream' },
    payload: await pictureOf(colourOf(mark)),
  })
  if (res.statusCode !== 200) throw new Error(`PUT ${url}: ${res.statusCode} ${res.body}`)
  return (res.json() as { avatarId: string }).avatarId
}

/** Sets a photo for the account and takes it off again: its id, and what puts it back. */
export async function accountPhoto(ctx: Harness, mark: string) {
  const myPhoto = await setPhoto(ctx, '/me/avatar', mark)
  const { undoToken: myPhotoUndo } = await ok(ctx, 'DELETE', '/me/avatar')
  return { myPhoto, myPhotoUndo }
}

/** Makes it that everything happened to the task `days` earlier. No clock here goes back. */
async function backdate(ctx: Harness, id: string, days: number) {
  await ctx.db.execute(
    sql`update tasks set created_at = created_at - make_interval(days => ${days}) where id = ${id}`,
  )
  await ctx.db.execute(
    sql`update events set occurred_at = occurred_at - make_interval(days => ${days}) where object_id = ${id}`,
  )
}

/**
 * A folder in the private workspace of `ctx`. Not by the API, which refuses a taken name: were it
 * to ask another place whether it is, that should show in the answers and not here.
 */
async function putFolder(ctx: Harness, name: string): Promise<string> {
  const { workspaceId } = await ok<{ workspaceId: WorkspaceId }>(ctx, 'GET', '/auth/me')
  const [id, now] = [newId(noteFolderId), ctx.app.clock()]
  await ctx.db.insert(noteFolders).values({ id, workspaceId, name, createdAt: now, updatedAt: now })
  return id
}

/** The report of the upgrade in the private workspace of `ctx`, with one guess to look at. */
export async function reportMigration(ctx: Harness, mark: string, person: string): Promise<void> {
  const { workspaceId } = await ok<{ workspaceId: WorkspaceId }>(ctx, 'GET', '/auth/me')
  const counts = { before: {}, after: {}, moved: {} }
  await ctx.db.insert(migrationReports).values({
    workspaceId,
    ranAt: ctx.app.clock(),
    backupRef: mark,
    backupBytes: '1',
    counts,
    items: [
      {
        key: 'guess',
        section: 'names',
        type: 'person',
        id: person,
        title: mark,
        was: mark,
        now: mark,
        why: null,
        attention: true,
        checked: false,
      },
    ],
  })
}

/**
 * One thing of each kind in the private workspace of `ctx`, with `mark` in each text, link and
 * address, and each where the lists of today, of this week and of what waits show it. `shared` is
 * the name of an address, a link and a deleted folder that others may have too.
 */
export async function fill(ctx: Harness, mark: string, shared: string): Promise<Ids> {
  const post = (url: string, body?: object) => ok<{ id: string }>(ctx, 'POST', url, body)
  const notes = `${sentenceOf(mark)}\n\n- [ ] ${itemOf(mark)}\n- [ ] other ${itemOf(mark)}`
  const { id: user } = await ok<{ id: string }>(ctx, 'GET', '/auth/me')
  const { projects } = await ok<{ projects: { id: string }[] }>(ctx, 'GET', '/projects')
  const inbox = projects[0]!.id

  const project = await createProject(ctx, `${mark} project`)
  await ok(ctx, 'PATCH', `/projects/${project}`, { purpose: mark, endDate: '2027-01-15' })
  await ok(ctx, 'PUT', `/projects/${project}/weeks/${TODAY}`, { line: mark })
  const { stages } = await ok(ctx, 'PUT', `/projects/${project}/stages`, {
    stages: [{ name: `${mark} stage` }],
  })
  const archived = await createProject(ctx, `${mark} archived`)
  await ok(ctx, 'PATCH', `/projects/${archived}`, { archived: true })

  const organisation = await createOrganisation(ctx, { name: `${mark} firm`, type: mark })
  const { circles } = await ok(ctx, 'PUT', '/people/circles', { circles: [{ name: mark }] })
  await ok(ctx, 'PATCH', `/people/circles/${circles[0].id}`, { touchEvery: '1w' })
  // Someone in it who was never spoken to is overdue.
  await ctx.db.execute(
    sql`update circles set touch_set_at = touch_set_at - interval '30 days' where id = ${circles[0].id}`,
  )
  const person = await createPerson(ctx, {
    name: `${mark} Person`,
    note: notes,
    projectIds: [project],
    circleIds: [circles[0].id],
    birthday: { calendar: 'solar', year: 1990, month: 1, day: 4 },
    aliases: [{ name: `${mark} alias` }],
    channels: [
      { kind: 'email', value: addressOf(mark) },
      { kind: 'email', value: addressOf(shared) },
    ],
  })
  const { roles } = await ok(ctx, 'PUT', `/people/${person.id}/roles`, {
    roles: [{ organisationId: organisation.id, title: mark, from: '2024-03' }],
  })
  await setPhoto(ctx, `/people/${person.id}/avatar`, `${mark} taken off`)
  const { undoToken: photoUndo } = await ok(ctx, 'DELETE', `/people/${person.id}/avatar`)
  const friend = await createPerson(ctx, { name: `${mark} Friend`, circleIds: [circles[0].id] })
  const photo = await setPhoto(ctx, `/people/${friend.id}/avatar`, mark)

  const inProject = (title: string, fields: object = {}) =>
    createTask(ctx, project, `${mark} ${title}`, undefined, { notes, ...fields })
  const task = await inProject('task', {
    scheduledOn: TODAY,
    dueAt: '2026-12-29T12:00:00Z',
    stageId: stages[0].id,
  })
  const blocker = await inProject('blocker', { scheduledOn: '2026-12-27' })
  await ok(ctx, 'PUT', `/tasks/${task}/dependencies/${blocker}`)
  await ok(ctx, 'PATCH', `/tasks/${blocker}`, { dueAt: '2026-12-27T12:00:00Z' })
  await ok(ctx, 'PATCH', `/tasks/${blocker}`, { dueAt: '2026-12-30T12:00:00Z' })
  const parent = await inProject('parent')
  await createTask(ctx, project, `${mark} subtask`, parent)
  for (const status of ['in_progress', 'done', 'cancelled']) {
    await ok(ctx, 'PATCH', `/tasks/${await inProject(status)}`, { status })
  }
  // Untouched is what nothing happened to for weeks, or on the day it was planned for.
  await backdate(ctx, await inProject('backlog', { status: 'backlog' }), 70)
  await backdate(ctx, await inProject('left', { scheduledOn: '2026-12-27' }), 3)

  const weekly = {
    startsLocal: FIRST,
    rrule: 'FREQ=WEEKLY;BYDAY=MO',
    projectId: project,
    attendeeIds: [person.id],
    location: mark,
    joinUrl: linkOf(mark),
    note: mark,
  }
  const { meetingId: meeting } = await createMeeting(ctx, { title: `${mark} meeting`, ...weekly })
  await ok(ctx, 'DELETE', `/meetings/${meeting}/occurrences/${CANCELLED}`)
  const { change } = await ok(ctx, 'PATCH', `/meetings/${meeting}`, { durationMinutes: 45 })
  const { meetingId: series } = await createMeeting(ctx, {
    title: `${mark} series`,
    ...weekly,
    startsLocal: SERIES_FIRST,
    rrule: 'FREQ=WEEKLY;BYDAY=TU',
  })
  const { meetingId: laterPart } = await ok(ctx, 'POST', `/meetings/${series}/successors`, {
    from: LATER,
    title: `${mark} later`,
  })

  const message = await ok<{ id: string; threadId: string }>(ctx, 'POST', '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: `${mark} message`,
    body: notes,
    occurredAt: '2026-12-27T10:00:00Z',
    projectId: project,
    awaitingReply: true,
    followUpOn: TODAY,
    parties: [
      { type: 'person', id: person.id, role: 'to', address: addressOf(mark) },
      { type: 'organisation', id: organisation.id, role: 'cc' },
      { type: 'address', address: `other-${addressOf(mark)}`, label: mark, role: 'cc' },
    ],
  })
  await post('/communication', {
    direction: 'received',
    channel: 'email',
    subject: `${mark} message`,
    occurredAt: '2026-12-27T11:00:00Z',
    parties: [{ type: 'address', address: addressOf(shared), label: mark, role: 'from' }],
  })

  const reading = await createReading(ctx, { kind: 'link', url: linkOf(mark) })
  await ok(ctx, 'PATCH', `/reading/${reading.id}`, {
    title: `${mark} reading`,
    projectId: project,
    recommendedById: person.id,
    planOn: TODAY,
  })
  const read = await createReading(ctx, { kind: 'book', title: `${mark} book` })
  await ok(ctx, 'PATCH', `/reading/${read.id}`, { status: 'done', author: mark })

  const folder = await post('/notes/folders', { name: `${mark} folder` })
  const note = await post('/notes', { title: `${mark} note`, body: notes, folderId: folder.id })
  for (const anchor of [
    { type: 'meeting', id: meeting, occurrenceId: HELD },
    { type: 'project', id: project },
    { type: 'person', id: person.id },
    { type: 'organisation', id: organisation.id },
  ]) {
    await post('/notes', {
      body: `${notes}\n\nWith [@${mark}](ctws://person/${person.id}).`,
      anchor,
    })
  }
  await ok(ctx, 'PUT', `/notes/days/${TODAY}`, { body: notes })

  const things = {
    task,
    reading: reading.id,
    person: person.id,
    meeting,
    project,
    organisation: organisation.id,
    communication: message.id,
    note: note.id,
  }
  for (const [type, id] of Object.entries(things)) {
    await ok(ctx, 'PUT', `/reminders/${type}/${id}`, { onDay: TODAY, why: mark })
    await post('/resources', { owner: { type, id }, url: linkOf(mark), name: mark })
  }
  await post('/resources', { owner: { type: 'task', id: task }, url: linkOf(shared) })
  await createReading(ctx, { kind: 'link', url: linkOf(shared) })
  const relation = await post('/relations', {
    from: { type: 'task', id: task },
    to: { type: 'note', id: note.id },
    note: mark,
  })
  const resource = await post('/resources', {
    owner: { type: 'project', id: project },
    url: `${linkOf(mark)}/pinned`,
    name: `${mark} link`,
  })
  await ok(ctx, 'PATCH', `/resources/${resource.id}`, { pinnedRank: 1 })
  const otherResource = await post('/resources', {
    owner: { type: 'project', id: project },
    url: `${linkOf(mark)}/other`,
  })

  const deletedNote = await post('/notes', { title: `${mark} deleted`, body: notes })
  const deletion = await remove(ctx, `/notes/${deletedNote.id}`)
  const otherDeletion = await remove(ctx, `/tasks/${await inProject('deleted')}`)
  const gone = await createProject(ctx, `${mark} gone`)
  const taskDeletion = await remove(
    ctx,
    `/tasks/${await createTask(ctx, gone, `${mark} without a project`)}`,
  )
  const projectDeletion = await remove(ctx, `/projects/${gone}`)
  const folderDeletion = await remove(ctx, `/notes/folders/${await putFolder(ctx, backOf(shared))}`)
  const once = await createMeeting(ctx, { title: `${mark} once`, startsLocal: HELD })
  const meetingDeletion = await remove(ctx, `/meetings/${once.meetingId}`)
  const deletedLink = await post('/resources', {
    owner: { type: 'project', id: project },
    url: `${linkOf(mark)}/deleted`,
  })
  const resourceDeletion = await remove(ctx, `/resources/${deletedLink.id}`)

  await reportMigration(ctx, mark, person.id)

  return {
    ...things,
    user,
    stage: stages[0].id,
    blocker,
    role: roles[0].id,
    channel: person.channels[0]!.id,
    alias: person.aliases[0]!.id,
    circle: circles[0].id,
    thread: message.threadId,
    series,
    laterPart,
    change,
    folder: folder.id,
    relation: relation.id,
    resource: resource.id,
    otherResource: otherResource.id,
    photo,
    myPhoto: photo,
    photoUndo,
    myPhotoUndo: photoUndo,
    deletedNote: deletedNote.id,
    deletion,
    otherDeletion,
    taskDeletion,
    projectDeletion,
    folderDeletion,
    meetingDeletion,
    resourceDeletion,
    inbox,
    // Only a team has one, made when this has become one.
    invitation: randomUUID(),
    mark,
    shared,
  }
}

/**
 * More of each kind in the private workspace of `ctx`, before and after all that `fill` makes, and
 * the address, link and other names of each of `shared`. So a count, a first, a last, and an "only
 * one" that took these in would be another.
 */
export async function fillMore(ctx: Harness, ids: Ids, shared: readonly string[]): Promise<void> {
  const { mark } = ids
  const post = (url: string, body: object) => ok<{ id: string }>(ctx, 'POST', url, body)
  const project = await createProject(ctx, `${mark} more`)
  await ok(ctx, 'PATCH', `/projects/${project}`, { purpose: mark, endDate: '2026-12-30' })
  await ok(ctx, 'PUT', `/projects/${project}/weeks/${TODAY}`, { line: mark })
  const organisation = await createOrganisation(ctx, { name: `${mark} more`, type: `a ${mark}` })
  const named = shared.map((name) => ({ name }))
  await ok(ctx, 'PUT', `/projects/${project}/stages`, { stages: named })
  await ok(ctx, 'PUT', '/people/circles', { circles: [{ id: ids.circle, name: mark }, ...named] })
  for (const name of shared) {
    for (const folder of [name, backOf(name)]) await putFolder(ctx, folder)
    const holder = await createPerson(ctx, {
      name: `${mark} ${name}`,
      channels: [{ kind: 'email', value: addressOf(name) }],
    })
    await post('/resources', { owner: { type: 'person', id: holder.id }, url: linkOf(name) })
    await createReading(ctx, { kind: 'link', url: linkOf(name) })
    await post('/communication', {
      direction: 'received',
      channel: 'email',
      subject: `${mark} message`,
      occurredAt: '2026-12-27T12:00:00Z',
      parties: [{ type: 'address', address: addressOf(name), label: mark, role: 'from' }],
    })
  }
  for (const [n, day] of ['2026-09-01', '2026-12-26', TODAY, '2027-01-20'].entries()) {
    const title = `${mark} ${day}`
    const [from, until] = [`${day}T07:00:00Z`, `${day}T23:00:00Z`]
    const isPast = day <= TODAY
    const person = await createPerson(ctx, {
      name: title,
      circleIds: [circleId.parse(ids.circle)],
      birthday: { calendar: 'solar', year: 1980, month: 12, day: 28 + n },
    })
    await ok(ctx, 'PUT', `/people/${person.id}/roles`, {
      roles: [{ organisationId: organisation.id, title: mark, from: '2020-01' }],
    })
    const plan = { projectId: project, title, scheduledOn: day, dueAt: until }
    const { id: task } = await post('/tasks', plan)
    const { id: done } = await post('/tasks', { projectId: project, title })
    await ok(ctx, 'PATCH', `/tasks/${done}`, { status: 'done' })
    await backdate(ctx, task, 200 - n)
    await backdate(ctx, done, n === 0 ? 200 : n)
    await createMeeting(ctx, {
      title,
      startsLocal: `${day}T07:30`,
      attendeeIds: [person.id],
      projectId: project,
    })
    if (isPast) {
      await post('/communication', {
        direction: 'sent',
        channel: 'email',
        subject: title,
        occurredAt: from,
        awaitingReply: true,
        followUpOn: day,
        parties: [{ type: 'person', id: person.id, role: 'to' }],
      })
    }
    const book = await createReading(ctx, { kind: 'book', title })
    await ok(ctx, 'PATCH', `/reading/${book.id}`, isPast ? { status: 'done' } : { planOn: day })
    const { id: note } = await post('/notes', { title, body: sentenceOf(mark) })
    if (day !== TODAY) await ok(ctx, 'PUT', `/notes/days/${day}`, { body: title })
    await post('/relations', { from: { type: 'task', id: task }, to: { type: 'note', id: note } })
    await ok(ctx, 'PUT', `/reminders/task/${task}`, { onDay: isPast ? TODAY : day, why: mark })
    const link = await post('/resources', {
      owner: { type: 'project', id: project },
      url: `${linkOf(mark)}/${day}`,
    })
    await ok(ctx, 'PATCH', `/resources/${link.id}`, { pinnedRank: n + 1 })
    await post('/notes/folders', { name: title })
    const gone = await post('/notes', { title, body: mark })
    await remove(ctx, `/notes/${gone.id}`)
  }
  await ctx.db.execute(
    sql`update events set occurred_at = occurred_at + interval '30 minutes' where object_id = ${project}`,
  )
}

/**
 * A team of the account `owner`, full of what `make` puts in it. Most endpoints do not answer for a
 * team, and some never will, so an account of its own fills its private workspace, which then
 * becomes the team.
 */
export async function filledTeam(
  ctx: Harness,
  owner: string,
  mark: string,
  make: (maker: Harness, mark: string) => Promise<Ids>,
): Promise<{ id: WorkspaceId; ids: Ids }> {
  const maker = await secondUser(ctx, `maker-of-${owner}@example.com`)
  const ids = await make(maker, mark)
  const { workspaceId: id } = await ok<{ workspaceId: WorkspaceId }>(maker, 'GET', '/auth/me')
  await ctx.db
    .update(workspaces)
    .set({ kind: 'team', name: `${mark} team`, color: 'teal' })
    .where(eq(workspaces.id, id))
  await ctx.db
    .update(workspaceMembers)
    .set({ userId: owner as never })
    .where(eq(workspaceMembers.workspaceId, id))
  // In a team a reminder is of a member.
  await ctx.db.execute(sql`
    with had as (delete from reminders where workspace_id = ${id} returning *)
    insert into member_reminders
      (workspace_id, object_type, object_id, user_id, on_day, why, created_at, parts)
    select workspace_id, object_type, object_id, ${owner}, on_day, why, created_at, parts from had`)
  // What he did to its meetings is his own to undo.
  await ctx.db.execute(sql`
    update events set by_id = ${owner} where workspace_id = ${id} and object_type = 'meeting'`)
  // Of its meetings, one that goes on as another is for its owner, and the others for all.
  const parts = [ids.series, ids.laterPart]
  for (const meetingId of parts) {
    await ctx.db.execute(sql`
      insert into meeting_members (workspace_id, meeting_id, user_id)
      values (${id}, ${meetingId}, ${owner})`)
  }
  await ctx.db.execute(sql`
    update meetings set whole_team = true
    where workspace_id = ${id} and id not in (${parts[0]}, ${parts[1]})`)
  return { id, ids }
}
