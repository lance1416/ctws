/**
 * Whether a server works on the database it was given: signs in, then reads and changes one thing
 * of each of a few kinds, and deletes a task and brings it back. CI runs it on a new version, then
 * on the release before on that same database, which a person who goes back gets, and then on the
 * new one again. Each run leaves another task deleted, and the next one brings it back.
 *
 *   node tools/step-back/smoke.mjs --base http://localhost:3000 \
 *     --account someone@example.com --password '...' [--register] [--teams]
 *
 * With `--register` it makes the account and the things. Without, it signs in, finds those that a
 * run before made, whichever version that was, and reads what that run wrote. With `--teams` it
 * makes two teams too and deletes one, or brings back the one that a run before deleted. That takes
 * an admin, and a version that knows teams: to one before, the list of what this account deleted
 * has an entry of a kind that it cannot read, so it is given another account. It stops with exit
 * code 1 at the first answer that is not a 2xx, or that does not say what was written.
 */
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'

const { values: opt } = parseArgs({
  options: {
    base: { type: 'string' },
    account: { type: 'string' },
    password: { type: 'string' },
    register: { type: 'boolean', default: false },
    teams: { type: 'boolean', default: false },
  },
})
if (!opt.base || !opt.account || !opt.password) {
  throw new Error('give --base, --account and --password')
}

let cookie = ''

/**
 * Every failure says which request it was, and how its answer began. `team` is the workspace that it
 * is for, when it is not the account's own.
 */
async function call(method, path, body, team) {
  const asked = `${method} ${path}`
  const headers = {
    'x-ctws-client': 'web',
    ...(body ? { 'content-type': 'application/json' } : {}),
    ...(cookie ? { cookie } : {}),
    ...(team ? { 'x-ctws-workspace': team } : {}),
  }
  let res
  let text
  try {
    res = await fetch(`${opt.base}/api/v1${path}`, {
      method,
      headers,
      body: body && JSON.stringify(body),
    })
    text = await res.text()
  } catch (error) {
    const status = res ? ` ${res.status}, cut off` : ' no answer'
    throw new Error(
      `${asked} ->${status}: ${error.cause?.code ?? error.cause?.message ?? error.message}`,
    )
  }
  const answer = `${asked} -> ${res.status} ${text.slice(0, 500)}`
  if (!res.ok) throw new Error(answer)
  const set = res.headers.get('set-cookie')
  if (set) cookie = set.split(';')[0]
  if (!text) return null
  try {
    return JSON.parse(text)
  } catch {
    throw new Error(`${answer}\nThis is not JSON.`)
  }
}

const NAME = 'Step back'
/** The task that is deleted from one run to the next. */
const AWAY = 'Step back, deleted'

/** The things of a new account; answers the path of each. */
async function make() {
  const project = await call('POST', '/projects', { name: NAME })
  const task = await call('POST', '/tasks', { projectId: project.id, title: NAME })
  const away = await call('POST', '/tasks', { projectId: project.id, title: AWAY })
  const note = await call('POST', '/notes', { title: NAME, body: 'As it was' })
  const meeting = await call('POST', '/meetings', {
    title: NAME,
    startsLocal: '2026-03-02T09:00',
    timeZone: 'UTC',
    durationMinutes: 30,
  })
  return pathsOf(project, task, away, note, meeting)
}

/** The same things, out of the lists that a page shows them in, once the deleted one is back. */
async function find() {
  const { deletions } = await call('GET', '/deletions?type=task')
  const deleted = deletions.find((x) => x.title === AWAY)
  assert(deleted, `"${AWAY}" is not in the list of what was deleted`)
  await call('POST', `/deletions/${deleted.id}/restore`)
  const one = (list, key, name = NAME) => {
    const found = list.find((x) => x[key] === name)
    assert(found, `"${name}" is not in its list`)
    return found
  }
  const project = one((await call('GET', '/projects')).projects, 'name')
  const { tasks } = await call('GET', `/tasks?projectId=${project.id}`)
  const { notes } = await call('GET', '/notes')
  const { meetings } = await call('GET', '/meetings?view=all')
  const [task, away] = [one(tasks, 'title'), one(tasks, 'title', AWAY)]
  return pathsOf(project, task, away, one(notes, 'title'), one(meetings, 'title'))
}

/** In the order in which they were made. */
const teamNames = async () => (await call('GET', '/auth/me')).teams.map((x) => x.name)

async function inboxOf(team) {
  const { projects } = await call('GET', '/projects', undefined, team)
  return projects.find((x) => x.isInbox).id
}

const pathsOf = (project, task, away, note, meeting) => ({
  project: `/projects/${project.id}`,
  task: `/tasks/${task.id}`,
  away: `/tasks/${away.id}`,
  note: `/notes/${note.id}`,
  meeting: `/meetings/${meeting.meetingId}`,
  reminder: `/reminders/task/${task.id}`,
})

const { account: email, password } = opt
if (opt.register) await call('POST', '/auth/register', { email, password, timezone: 'UTC' })
else await call('POST', '/auth/login', { email, password })
const { now } = await call('GET', '/auth/me')
const paths = opt.register ? await make() : await find()

/** What a run at this time writes. The time is in it, so that no run takes an old text for its own. */
function changesAt(time) {
  const text = `Changed at ${time}`
  const nextDay = new Date(Date.parse(time) + 24 * 3_600_000).toISOString().slice(0, 10)
  return {
    project: { purpose: text },
    task: { notes: text },
    away: { notes: text },
    note: { body: text },
    meeting: { location: text },
    reminder: { onDay: nextDay, why: text },
  }
}

const read = async (kind) => {
  const answer = await call('GET', paths[kind])
  return kind === 'reminder' ? answer.reminder : answer
}

async function holds(changes) {
  for (const [kind, change] of Object.entries(changes)) {
    const thing = await read(kind)
    assert.partialDeepStrictEqual(thing, change, `GET ${paths[kind]} does not say what was written`)
  }
}

if (!opt.register) {
  const { body } = await read('note')
  const [, time] = /^Changed at (\S+)$/.exec(body) ?? []
  assert(time, `GET ${paths.note} does not say what the run before wrote`)
  await holds(changesAt(time))
}

const changes = changesAt(now)
for (const [kind, change] of Object.entries(changes)) {
  await call(kind === 'reminder' ? 'PUT' : 'PATCH', paths[kind], change)
}

const { undo } = await call('DELETE', paths.task)
assert(undo, 'the deleted task cannot be brought back')
await call('POST', `/deletions/${undo.deletionId}/restore`)
await holds(changes)
// Last, for the next run to bring back.
await call('DELETE', paths.away)

if (opt.teams) {
  if (opt.register) {
    for (const name of [NAME, AWAY]) {
      const team = await call('POST', '/teams', { name, color: 'teal', yourName: 'Step Back' })
      await call('POST', '/tasks', { projectId: await inboxOf(team.id), title: name }, team.id)
    }
  } else {
    const { deletions } = await call('GET', '/deletions?type=team')
    const deleted = deletions.find((x) => x.title === AWAY)
    assert(deleted, `the team "${AWAY}" is not in the list of what was deleted`)
    assert.deepEqual(await teamNames(), [NAME], 'the deleted team is not closed')
    await call('POST', `/deletions/${deleted.id}/restore`)
  }
  assert.deepEqual(await teamNames(), [NAME, AWAY], 'not both teams are there')
  const { teams } = await call('GET', '/auth/me')
  for (const { id, name } of teams) {
    const { tasks } = await call('GET', `/tasks?projectId=${await inboxOf(id)}`, undefined, id)
    assert.deepEqual(
      tasks.map((x) => x.title),
      [name],
      `the team "${name}" does not have its task`,
    )
  }
  const away = teams.find((x) => x.name === AWAY)
  await call('POST', '/teams/this/remove', { name: AWAY }, away.id)
  assert.deepEqual(await teamNames(), [NAME], 'the deleted team is not closed')
}

const { version } = await call('GET', '/health')
console.log(`${version} works for ${opt.account}`)
