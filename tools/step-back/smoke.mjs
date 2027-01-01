/**
 * Whether a server works on the database it was given: signs in, then reads and changes one thing
 * of each of a few kinds, and deletes a task and brings it back. CI runs it on a new version, and
 * then on the release before on that same database, which a person who goes back gets.
 *
 *   node tools/step-back/smoke.mjs --base http://localhost:3000 \
 *     --account someone@example.com --password '...' [--register]
 *
 * With `--register` it makes the account and the things. Without, it signs in, finds those that a
 * run before made, whichever version that was, and reads what that run wrote. It stops with exit code 1 at the first answer that
 * is not a 2xx, or that does not say what was written.
 */
import assert from 'node:assert/strict'
import { parseArgs } from 'node:util'

const { values: opt } = parseArgs({
  options: {
    base: { type: 'string' },
    account: { type: 'string' },
    password: { type: 'string' },
    register: { type: 'boolean', default: false },
  },
})
if (!opt.base || !opt.account || !opt.password) {
  throw new Error('give --base, --account and --password')
}

let cookie = ''

/** Every failure says which request it was, and how its answer began. */
async function call(method, path, body) {
  const asked = `${method} ${path}`
  const headers = {
    'x-ctws-client': 'web',
    ...(body ? { 'content-type': 'application/json' } : {}),
    ...(cookie ? { cookie } : {}),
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

/** The things of a new account; answers the path of each. */
async function make() {
  const project = await call('POST', '/projects', { name: NAME })
  const task = await call('POST', '/tasks', { projectId: project.id, title: NAME })
  const note = await call('POST', '/notes', { title: NAME, body: 'As it was' })
  const meeting = await call('POST', '/meetings', {
    title: NAME,
    startsLocal: '2026-03-02T09:00',
    timeZone: 'UTC',
    durationMinutes: 30,
  })
  return pathsOf(project, task, note, meeting)
}

/** The same things, out of the lists that a page shows them in. */
async function find() {
  const one = (list, key) => {
    const found = list.find((x) => x[key] === NAME)
    assert(found, `"${NAME}" is not in its list`)
    return found
  }
  const project = one((await call('GET', '/projects')).projects, 'name')
  const { tasks } = await call('GET', `/tasks?projectId=${project.id}`)
  const { notes } = await call('GET', '/notes')
  const { meetings } = await call('GET', '/meetings?view=all')
  return pathsOf(project, one(tasks, 'title'), one(notes, 'title'), one(meetings, 'title'))
}

const pathsOf = (project, task, note, meeting) => ({
  project: `/projects/${project.id}`,
  task: `/tasks/${task.id}`,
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

const { version } = await call('GET', '/health')
console.log(`${version} works for ${opt.account}`)
