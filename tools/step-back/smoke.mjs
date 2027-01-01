/**
 * Whether a server works on the database it was given: signs in, then reads and changes one thing
 * of each of a few kinds, and deletes a task and brings it back. CI runs it on a new version, and
 * then on the release before on that same database, which a person who goes back gets.
 *
 *   node tools/step-back/smoke.mjs --base http://localhost:3000 \
 *     --account someone@example.com --password '...' [--register]
 *
 * With `--register` it makes the account and the things. Without, it signs in and finds those that
 * a run before made, whichever version that was. It stops with exit code 1 at the first answer that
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

async function call(method, path, body) {
  const res = await fetch(`${opt.base}/api/v1${path}`, {
    method,
    headers: {
      'x-ctws-client': 'web',
      ...(body ? { 'content-type': 'application/json' } : {}),
      ...(cookie ? { cookie } : {}),
    },
    body: body && JSON.stringify(body),
  })
  const set = res.headers.get('set-cookie')
  if (set) cookie = set.split(';')[0]
  const text = await res.text()
  if (!res.ok) throw new Error(`${method} ${path} -> ${res.status} ${text}`)
  return text ? JSON.parse(text) : null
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

// Another text at each run, so that what a run before wrote is not taken for a change.
const text = `Changed at ${now}`
const tomorrow = new Date(Date.parse(now) + 24 * 3_600_000).toISOString().slice(0, 10)
const changes = {
  project: { purpose: text },
  task: { notes: text },
  note: { body: text },
  meeting: { location: text },
  reminder: { onDay: tomorrow, why: text },
}
for (const [kind, change] of Object.entries(changes)) {
  await call('GET', paths[kind])
  await call(kind === 'reminder' ? 'PUT' : 'PATCH', paths[kind], change)
}

const { undo } = await call('DELETE', paths.task)
assert(undo, 'the deleted task cannot be brought back')
await call('POST', `/deletions/${undo.deletionId}/restore`)

for (const [kind, change] of Object.entries(changes)) {
  const answer = await call('GET', paths[kind])
  assert.partialDeepStrictEqual(kind === 'reminder' ? answer.reminder : answer, change, kind)
}

const { version } = await call('GET', '/health')
console.log(`${version} works for ${opt.account}`)
