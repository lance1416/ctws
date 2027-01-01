import type { WorkspaceId } from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import type { ObjectStore } from '../../src/platform/storage'
import { workspaceMembers, workspaces } from '../../src/shell/auth/tables'
import { migrationReports } from '../../src/shell/migration'
import {
  addressOf,
  CANCELLED,
  FIRST,
  HELD,
  type Ids,
  itemOf,
  LATER,
  linkOf,
  PHOTO,
  sentenceOf,
  SERIES_FIRST,
  SHARED_ADDRESS,
  SHARED_LINK,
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

/** A store that keeps files for as long as the test runs. */
export function memoryStore(): ObjectStore {
  const kept = new Map<string, { body: Buffer; contentType: string }>()
  return {
    put: async (key, body, contentType) => void kept.set(key, { body, contentType }),
    get: async (key) => kept.get(key) ?? null,
    remove: async (key) => void kept.delete(key),
    probe: async () => 'ready',
  }
}

/** Sets the photo of the account or of a person, by its address, and answers its id. */
export async function setPhoto(ctx: Harness, url: string): Promise<string> {
  const res = await ctx.app.inject({
    method: 'PUT',
    url: `/api/v1${url}?x=0&y=0&size=64`,
    headers: { ...ctx.authed, 'content-type': 'application/octet-stream' },
    payload: PHOTO,
  })
  if (res.statusCode !== 200) throw new Error(`PUT ${url}: ${res.statusCode} ${res.body}`)
  return (res.json() as { avatarId: string }).avatarId
}

/**
 * One thing of each kind in the private workspace of `ctx`, with `mark` in each text, link and
 * address, and each where the lists of today, of this week and of what waits show it.
 */
export async function fill(ctx: Harness, mark: string): Promise<Ids> {
  const post = (url: string, body?: object) => ok<{ id: string }>(ctx, 'POST', url, body)
  const notes = `${sentenceOf(mark)}\n\n- [ ] ${itemOf(mark)}\n- [ ] other ${itemOf(mark)}`
  const { id: user, workspaceId } = await ok<{ id: string; workspaceId: WorkspaceId }>(
    ctx,
    'GET',
    '/auth/me',
  )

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
  const person = await createPerson(ctx, {
    name: `${mark} Person`,
    note: notes,
    projectIds: [project],
    circleIds: [circles[0].id],
    birthday: { calendar: 'solar', year: 1990, month: 1, day: 4 },
    aliases: [{ name: `${mark} alias` }],
    channels: [
      { kind: 'email', value: addressOf(mark) },
      { kind: 'email', value: SHARED_ADDRESS },
    ],
  })
  const { roles } = await ok(ctx, 'PUT', `/people/${person.id}/roles`, {
    roles: [{ organisationId: organisation.id, title: mark, from: '2024-03' }],
  })
  await setPhoto(ctx, `/people/${person.id}/avatar`)
  const { undoToken: photoUndo } = await ok(ctx, 'DELETE', `/people/${person.id}/avatar`)
  const friend = await createPerson(ctx, { name: `${mark} Friend` })
  const photo = await setPhoto(ctx, `/people/${friend.id}/avatar`)
  const myPhoto = await setPhoto(ctx, '/me/avatar')
  const { undoToken: myPhotoUndo } = await ok(ctx, 'DELETE', '/me/avatar')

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
  // Untouched is what nothing happened to for weeks, and no clock here goes back.
  const old = await inProject('backlog', { status: 'backlog' })
  await ctx.db.execute(
    sql`update tasks set created_at = created_at - interval '70 days' where id = ${old}`,
  )
  await ctx.db.execute(
    sql`update events set occurred_at = occurred_at - interval '70 days' where object_id = ${old}`,
  )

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
    parties: [{ type: 'address', address: SHARED_ADDRESS, label: mark, role: 'from' }],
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
  await post('/resources', { owner: { type: 'task', id: task }, url: SHARED_LINK })
  await createReading(ctx, { kind: 'link', url: SHARED_LINK })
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

  const deletedNote = await post('/notes', { title: `${mark} deleted`, body: notes })
  const deletion = await remove(ctx, `/notes/${deletedNote.id}`)
  const otherDeletion = await remove(ctx, `/tasks/${await inProject('deleted')}`)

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
        id: person.id,
        title: mark,
        was: mark,
        now: mark,
        why: null,
        attention: true,
        checked: false,
      },
    ],
  })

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
    photo,
    myPhoto,
    photoUndo,
    myPhotoUndo,
    deletedNote: deletedNote.id,
    deletion,
    otherDeletion,
    mark,
  }
}

/**
 * A team of `owner` with one thing of each kind. Most endpoints do not answer for a team, and some
 * never will, so an account of its own fills its private workspace, which then becomes the team.
 */
export async function filledTeam(
  ctx: Harness,
  owner: Ids,
  mark: string,
): Promise<{ id: WorkspaceId; ids: Ids }> {
  const maker = await secondUser(ctx, `maker-of-${owner.user}@example.com`)
  const ids = await fill(maker, mark)
  const { workspaceId: id } = await ok<{ workspaceId: WorkspaceId }>(maker, 'GET', '/auth/me')
  await ctx.db
    .update(workspaces)
    .set({ kind: 'team', name: `${mark} team`, color: 'teal' })
    .where(eq(workspaces.id, id))
  await ctx.db
    .update(workspaceMembers)
    .set({ userId: owner.user as never })
    .where(eq(workspaceMembers.workspaceId, id))
  return { id, ids }
}
