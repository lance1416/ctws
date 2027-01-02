import type { ProjectMovementResponse } from '@ctws/contracts'
import { execFileSync } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import http from 'node:http'
import type { AddressInfo } from 'node:net'
import {
  type BrowserContext,
  type BrowserContextOptions,
  type Dialog,
  expect,
  type Locator,
  type Page,
  type Request,
  type Route,
  test as base,
} from '@playwright/test'
import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'

/**
 * Playwright's `test`, which fails at its end if a page did what its security policy refuses. A
 * test that means to be refused takes what it expects out of `refused`. A test that needs a context
 * of its own makes it with `newContext`, which watches it too and closes it at the end. What the
 * last step on a page brings is lost if the test closes that page itself.
 */
export const test = base.extend<{
  refused: string[]
  newContext: (options?: BrowserContextOptions) => Promise<BrowserContext>
}>({
  refused: async ({}, run) => {
    const refused: string[] = []
    await run(refused)
    expect(refused, 'refused by the page’s security policy').toEqual([])
  },
  context: async ({ context, refused }, run) => {
    await watchPolicy(context, refused)
    await run(context)
    await allReported(context)
  },
  newContext: async ({ browser, refused }, run) => {
    const made: BrowserContext[] = []
    await run(async (options) => {
      const context = await browser.newContext(options)
      made.push(context)
      await watchPolicy(context, refused)
      return context
    })
    for (const context of made) {
      await allReported(context)
      await context.close()
    }
  },
})

/**
 * The browser reports a refusal in a task after the one that was refused. A message and not a
 * timer: a test may have stopped the page's clock. A tab that is still opening may never answer.
 */
async function allReported(context: BrowserContext): Promise<void> {
  const nextTask = () =>
    new Promise<void>((done) => {
      const { port1, port2 } = new MessageChannel()
      port1.onmessage = () => done()
      port2.postMessage(null)
    })
  const reported = context.pages().map((page) => page.evaluate(nextTask).catch(() => {}))
  await Promise.race([Promise.all(reported), new Promise((done) => setTimeout(done, 5000))])
}

async function watchPolicy(context: BrowserContext, refused: string[]): Promise<void> {
  await context.exposeBinding('policyRefused', (_from, what: string) => void refused.push(what))
  await context.addInitScript(() => {
    const { policyRefused } = window as unknown as { policyRefused: (what: string) => void }
    window.addEventListener('securitypolicyviolation', (e) =>
      policyRefused(`${e.effectiveDirective} ${e.blockedURI} on ${location.pathname}`),
    )
  })
}

/** A unique email: register is rate limited per IP, and each test needs a workspace of its own. */
export const freshEmail = () =>
  `e2e-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@example.com`

export const PASSWORD = 'correct horse battery'

/**
 * Registers a brand-new user over the API, in the browser's own zone as the sign-up form does, and
 * goes on to `at`. Returns the email. `'/'` stays on the Workbench.
 *
 * Today is reached by clicking the icon bar rather than by `goto`: a fresh navigation leaves focus
 * where the document-level keys (the `g` chords, `/`, `f`) cannot see it.
 */
export async function registerFreshUser(page: Page, at: string = '/today'): Promise<string> {
  const email = freshEmail()
  const timezone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
  const res = await page.request.post('/api/v1/auth/register', {
    headers: WEB,
    data: { email, password: PASSWORD, timezone },
  })
  expect(res.status(), `register: ${await res.text()}`).toBe(201)

  await page.goto('/')
  // The main area is drawn once the session is known, on a phone too, where the account button
  // is not shown.
  await page.getByRole('main').waitFor()
  if (at === '/today') {
    // The icon bar from 1024 up; below it, the phone's tab bar.
    const wide = (page.viewportSize()?.width ?? 1280) >= 1024
    await page
      .getByRole('navigation', { name: wide ? 'Modules' : 'Main navigation' })
      .getByRole('link', { name: /^Today/ })
      .click()
  } else if (at !== '/') {
    await page.goto(at)
  }
  return email
}

/** Registers a brand-new user through the sign-up form, for the tests whose subject it is. */
export async function signUpThroughForm(page: Page): Promise<string> {
  const email = freshEmail()
  await page.goto('/signup')
  await fillSignUp(page, email)
  await page.getByTestId('current-user').waitFor()
  return email
}

/** Fills the sign-up page and sends it. */
export async function fillSignUp(page: Page, email: string): Promise<void> {
  await page.getByRole('heading', { name: 'Create an account' }).waitFor()
  await page.getByLabel('Email').fill(email)
  await page.getByLabel('Password', { exact: true }).fill(PASSWORD)
  await page.getByRole('button', { name: 'Create account' }).click()
}

/** Presses Sign out in the account menu; whether it signs out is the page's to decide. */
export async function pressSignOut(page: Page): Promise<void> {
  await page.getByTestId('current-user').click()
  await page.getByRole('menuitem', { name: 'Sign out' }).click()
}

/**
 * Signs out, waiting for the server's answer: it clears the session cookie, and must not land
 * after the next sign-in.
 */
export async function logOut(page: Page): Promise<void> {
  const out = page.waitForResponse((r) => new URL(r.url()).pathname === '/api/v1/auth/logout')
  await pressSignOut(page)
  await out
}

/**
 * A place on the frame's navigation: the icon bar from 1024 up, the phone's tab bar below it. The
 * inbox is not a place; it heads the Projects sidebar.
 */
export function navLink(page: Page, name: string): Locator {
  if (name === 'Inbox')
    return page.getByRole('navigation', { name: 'Projects' }).getByRole('link', { name: /^Inbox/ })
  const wide = (page.viewportSize()?.width ?? 1280) >= 1024
  return page
    .getByRole('navigation', { name: wide ? 'Modules' : 'Main navigation' })
    .getByRole('link', { name: wide ? name : new RegExp(`^${name}`) })
}

/** The capture box's text field. It is there only while the box is open. */
export const captureBox = (page: Page): Locator => page.getByRole('textbox', { name: 'Capture' })

/** Opens the capture box under the top bar, as its button does, unless it is open already. */
export async function openCapture(page: Page): Promise<Locator> {
  const box = captureBox(page)
  if (!(await box.isVisible())) await page.getByRole('button', { name: /^Capture/ }).click()
  await box.waitFor()
  return box
}

/** The capture box, named as the create inputs are, so `submitCreate` can reach it too. */
const CAPTURE = 'Capture…'

/** Captures a line and leaves the box open, as Enter does, for tests about what it then says. */
export async function captureLine(page: Page, text: string): Promise<void> {
  const created = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.ok() &&
      /\/api\/v1\/(tasks|reading)$/.test(new URL(r.url()).pathname),
  )
  const box = await openCapture(page)
  await box.fill(text)
  await box.press('Enter')
  await created
  await expect(box).toHaveValue('')
}

/**
 * Submits one of the create inputs (capture, new project, new task) and waits for the POST to be
 * acknowledged. Without the wait the next locator's auto-wait is the only thing between the test
 * and a slow API, which is a race under load.
 */
export async function submitCreate(page: Page, placeholder: string, text: string): Promise<void> {
  const created = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' &&
      r.ok() &&
      /\/api\/v1\/(tasks|projects)$/.test(new URL(r.url()).pathname),
  )
  const field =
    placeholder === CAPTURE ? await openCapture(page) : page.getByPlaceholder(placeholder)
  await field.fill(text)
  await field.press('Enter')
  await created
  if (placeholder === CAPTURE) {
    // The box empties for the next line, then closes, so it covers nothing the test does next.
    await expect(field).toHaveValue('')
    await field.press('Escape')
  }
}

// Opens a project from the list and waits for its task list to arrive. Creating a task while the
// first list fetch is still in flight is a race: the page's own refetch can be satisfied by that
// stale in-flight request, and the new task never shows up.
export async function openProject(page: Page, name: string): Promise<void> {
  const loaded = page.waitForResponse((r) => {
    const url = new URL(r.url())
    return (
      r.request().method() === 'GET' &&
      url.pathname === '/api/v1/tasks' &&
      url.searchParams.has('projectId')
    )
  })
  // From the overview, since other pages name projects too; scoped to <main>, since the sidebar
  // also lists every project by name.
  if (new URL(page.url()).pathname !== '/projects') await page.goto('/projects')
  await page.getByRole('heading', { level: 1, name: 'Projects' }).waitFor()
  await page.getByRole('main').getByRole('link', { name, exact: true }).click()
  await loaded
}

/** Opens a task from its row in a list, by its title: the row's middle is its status, a menu. */
export async function openRow(page: Page, title: string): Promise<void> {
  await page
    .getByRole('main')
    .locator('[data-row-title]')
    .filter({ hasText: title })
    .first()
    .click()
}

/** An open task, in its list's pane or in the inspector. */
const openTask = (page: Page): Locator =>
  page
    .getByRole('dialog', { name: 'Task details' })
    .or(page.getByRole('complementary', { name: 'Inspector' }))

/**
 * The open task's notes: the editor itself, not what stands in while its code loads, as a fill that
 * lands as one replaces the other would be lost.
 */
export async function taskNotes(page: Page): Promise<Locator> {
  const pane = openTask(page)
  await pane.locator('[data-markdown-editor] .cm-content').waitFor()
  return pane.getByRole('textbox', { name: 'Notes', exact: true })
}

/** The places a task's notes are written in, in any tab and over any line, and the box there. */
export const TASK_NOTES = {
  'a task’s notes': async (tab: Page, pid: string, line = '') => {
    await tab.goto(`${line}/projects/${pid}`)
    await openRow(tab, 'Pick a mover')
    return taskNotes(tab)
  },
  'a task’s notes in the inspector': async (tab: Page, pid: string, line = '', id = '') => {
    await tab.goto(`${line}/projects/${pid}?inspect=task:${id}`)
    return tab
      .getByLabel('Inspector', { exact: true })
      .getByRole('textbox', { name: 'Notes', exact: true })
  },
  'a task’s notes in full screen': async (tab: Page, pid: string, line = '') => {
    await tab.goto(`${line}/projects/${pid}`)
    await openRow(tab, 'Pick a mover')
    await tab.getByRole('button', { name: 'Full screen' }).click()
    return tab.getByRole('textbox', { name: 'Writing' })
  },
}

/** Does one thing to the open task and returns the body it saved. */
async function savedBy(page: Page, act: () => Promise<unknown>): Promise<Record<string, unknown>> {
  const done = taskPatched(page)
  await act()
  return (await done).request().postDataJSON() as Record<string, unknown>
}

/** Writes the open task's notes, and waits for them to save themselves. */
export const writeTaskNotes = async (page: Page, text: string) => {
  const notes = await taskNotes(page)
  return savedBy(page, () => notes.fill(text))
}

/** Renames the open task where its title is. */
export const renameTask = (page: Page, title: string) =>
  savedBy(page, async () => {
    const box = openTask(page).getByRole('textbox', { name: 'Title' })
    await box.fill(title)
    await box.press('Enter')
  })

/** Picks the open task's status. */
export const setDetailStatus = (page: Page, label: string) =>
  savedBy(page, async () => {
    await openTask(page)
      .getByRole('button', { name: /^Status:/ })
      .click()
    await page.getByRole('menuitem', { name: label, exact: true }).click()
  })

/** Opens one of the open task's days, and returns its menu. */
export async function openDay(page: Page, field: 'Planned' | 'Due'): Promise<Locator> {
  await openTask(page)
    .getByRole('button', { name: new RegExp(`^${field}:`) })
    .click()
  const menu = page.getByRole('dialog', { name: field, exact: true })
  await menu.waitFor()
  return menu
}

/** Types one of the open task's days, and its time of day if it is given one. */
export const setDay = (page: Page, field: 'Planned' | 'Due', day: string, time?: string) =>
  savedBy(page, async () => {
    const menu = await openDay(page, field)
    let box = menu.getByLabel(`${field}, typed`)
    await box.fill(day)
    if (time) {
      box = menu.getByLabel(`${field} time`)
      await box.fill(time)
    }
    await box.press('Enter')
  })

/** Presses one of a day menu's own choices: "today", "tomorrow", "next Monday". */
export const pickDay = (page: Page, field: 'Planned' | 'Due', choice: string) =>
  savedBy(page, async () => {
    const menu = await openDay(page, field)
    await menu.getByRole('button', { name: `${field} ${choice}`, exact: true }).click()
  })

/** Clears one of the open task's days. */
export const clearDay = (page: Page, field: 'Planned' | 'Due') =>
  savedBy(page, async () => {
    const menu = await openDay(page, field)
    await menu.getByRole('button', { name: `Clear ${field.toLowerCase()}`, exact: true }).click()
  })

/** One of the open task's "…" actions. */
export async function taskMore(page: Page, action: string): Promise<void> {
  await openTask(page).getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: action }).click()
}

/** A project page's New: "New N" on a desk, a "+" named New on a phone. */
export const headNew = (page: Page): Locator => page.getByRole('button', { name: /^New( N)?$/ })

/** Opens the "…" of the page's head and presses one of its actions: a sheet's on a phone. */
export async function headMore(page: Page, action: string | RegExp): Promise<void> {
  await page.getByRole('button', { name: 'More', exact: true }).first().click()
  await page
    .getByRole('menuitem', { name: action })
    .or(page.getByRole('dialog').getByRole('button', { name: action }))
    .click()
}

/** Opens the new-task dialog from a project's page, through its head's New. */
export async function openNewTask(page: Page): Promise<void> {
  await headNew(page).click()
  await page.getByRole('menuitem', { name: /^Task\b/ }).click()
}

/** Opens a task's pane from its project. */
export async function openTaskPane(page: Page, projectId: string, title: string) {
  await page.goto(`/projects/${projectId}`)
  await openRow(page, title)
  await expect(page.getByRole('dialog', { name: 'Task details' })).toBeVisible()
}

let isTestStack = false

/** Stops at a deployed instance: its compose project may have the name this shell says too. */
function mustBeTestStack(): void {
  if (isTestStack) return
  const run = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8' }).trim()
  const id = run('compose', 'ps', '-q', 'postgres')
  if (!id) throw new Error('No postgres in this compose project: set COMPOSE_PROJECT_NAME.')
  const label = '{{index .Config.Labels "com.docker.compose.project.config_files"}}'
  if (run('inspect', '-f', label, id).includes('compose.prod'))
    throw new Error('This compose project is a deployed instance: the e2e does not write to it.')
  isTestStack = true
}

/** Runs one statement on the stack's database; the e2e needs `docker compose` and the stack up. */
function psql(statement: string): string {
  mustBeTestStack()
  return execFileSync(
    'docker',
    [
      'compose',
      'exec',
      '-T',
      'postgres',
      'psql',
      '-v',
      'ON_ERROR_STOP=1',
      '-U',
      'ctws',
      '-d',
      'ctws',
      '-c',
      statement,
    ],
    { stdio: 'pipe' },
  ).toString()
}

/**
 * Puts a task at its stage since `at`, so "21d" can be tested without waiting three weeks. Like
 * `completedAt`, this goes to the database: the API stamps the stage's day itself, as it should.
 */
export function stageSince(taskId: string, at: string): void {
  if (!/^[0-9a-f-]{36}$/.test(taskId) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(at)) {
    throw new Error('stageSince: refusing a malformed argument')
  }
  const out = psql(`update tasks set stage_since = '${at}' where id = '${taskId}'`)
  if (!out.includes('UPDATE 1')) throw new Error(`stageSince: no row updated: ${out}`)
}

/**
 * Sets a finished task's completion to a fixed instant, in the database: the API offers no way to
 * set completed_at. A fixed instant, not one counted back from now, so the day it lands on is the
 * same whenever the suite runs.
 */
export function completedAt(taskId: string, at: string): void {
  if (!/^[0-9a-f-]{36}$/.test(taskId) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(at)) {
    throw new Error('completedAt: refusing a malformed argument')
  }
  const out = psql(
    `update tasks set completed_at = '${at}' where id = '${taskId}' and status = 'done'`,
  )
  if (!out.includes('UPDATE 1')) throw new Error(`completedAt: no row updated: ${out}`)
}

/**
 * Pushes a project's whole logged history back in time, in the database: the API offers no way to
 * write an event's timestamp.
 *
 * It moves the event log and not `updated_at`: the panel reads the log so that a reorder cannot
 * make a dead project look alive, and a helper that moved the wrong column would let a broken
 * panel pass.
 *
 * Days are counted on the account's calendar, so the history lands at noon `days` days before
 * today in `timeZone`: a plain `now() - 9 days` lands on the next day there late in the evening
 * across a change of clocks, and the count comes out one short.
 */
export function backdateProjectActivity(projectId: string, days: number, timeZone: string): void {
  if (
    !/^[0-9a-f-]{36}$/.test(projectId) ||
    !Number.isInteger(days) ||
    !/^[A-Za-z_]+(\/[A-Za-z_+-]+)*$/.test(timeZone)
  ) {
    throw new Error('backdateProjectActivity: refusing a malformed argument')
  }
  const noon = `((now() at time zone '${timeZone}')::date - ${days} + time '12:00') at time zone '${timeZone}'`
  const out = psql(
    // A task's history is in the shell's change log.
    `update events set occurred_at = ${noon} ` +
      `where object_type = 'task' and object_id in (select id from tasks where project_id = '${projectId}')`,
  )
  // A no-op update would leave the test proving nothing about history.
  if (/UPDATE 0/.test(out) || !out.includes('UPDATE')) {
    throw new Error(`backdateProjectActivity: no row updated: ${out}`)
  }
}

/**
 * A project's whole logged history put at one instant, for a spec on the pinned server, whose
 * clock the database's own `now()` does not share: `backdateProjectActivity` counts from that.
 */
export function projectActivityAt(projectId: string, at: string): void {
  if (!/^[0-9a-f-]{36}$/.test(projectId) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(at)) {
    throw new Error('projectActivityAt: refusing a malformed argument')
  }
  const out = psql(
    `update events set occurred_at = '${at}' ` +
      `where object_type = 'task' and object_id in (select id from tasks where project_id = '${projectId}')`,
  )
  if (/UPDATE 0/.test(out) || !out.includes('UPDATE')) {
    throw new Error(`projectActivityAt: no row updated: ${out}`)
  }
}

/** Has a project's tasks made at one instant, for a spec that asks what a day gone by held. */
export function tasksMadeAt(projectId: string, at: string): void {
  if (!/^[0-9a-f-]{36}$/.test(projectId) || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(at)) {
    throw new Error('tasksMadeAt: refusing a malformed argument')
  }
  const out = psql(`update tasks set created_at = '${at}' where project_id = '${projectId}'`)
  if (!/UPDATE [1-9]/.test(out)) throw new Error(`tasksMadeAt: no row updated: ${out}`)
}

/** Makes an account the admin: on a server that has accounts, one that registers never is. */
export function makeAdmin(email: string): void {
  if (!/^[\w.@-]+$/.test(email)) throw new Error('makeAdmin: refusing a malformed argument')
  const out = psql(`update users set role = 'admin' where email = '${email}'`)
  if (!out.includes('UPDATE 1')) throw new Error(`makeAdmin: no row updated: ${out}`)
}

/**
 * The lines that the admin's list of sign-ins has for the account of `email`, in place of its own.
 * Each is at a clock time in `zone`, some days before `today`, which the page is told too: taken
 * once, so that a run over midnight still has both on the same day.
 */
export function signInLines(
  email: string,
  { zone, today }: { zone: string; today: string },
  lines: { what: string; days: number; time: string; address: string; browser: string }[],
): void {
  const words = lines.flatMap((l) => [l.what, l.time, l.address, l.browser, zone])
  const isPlain = words.every((word) => /^[\w:./ ]+$/.test(word)) && /^[\d-]+$/.test(today)
  if (!/^[\w.@-]+$/.test(email) || !isPlain)
    throw new Error('signInLines: refusing a malformed argument')
  const values = lines.map(
    ({ what, days, time, address, browser }) =>
      `(${Number(days)}, '${time}'::time, '${what}', '${address}', '${browser}')`,
  )
  const out = psql(
    `delete from trace_lines where user_id = (select id from users where email = '${email}'); ` +
      `insert into trace_lines (id, at, what, user_id, address, browser) ` +
      `select gen_random_uuid(), ('${today}'::date - days + time) ` +
      `at time zone '${zone}', what, users.id, address, browser ` +
      `from users, (values ${values.join(', ')}) v(days, time, what, address, browser) ` +
      `where email = '${email}'`,
  )
  if (!out.includes(`INSERT 0 ${lines.length}`)) throw new Error(`signInLines: ${out}`)
}

/** Gives the signed-in account its name, which whoever is in a team has. */
export async function nameAccount(page: Page, name: string): Promise<void> {
  const [givenName, familyName = null] = name.split(' ')
  const res = await page.request.patch('/api/v1/auth/me', {
    headers: WEB,
    data: { givenName, familyName },
  })
  expect(res.status(), `name: ${await res.text()}`).toBe(200)
}

/** Puts the signed-in account in a team, in the database, as a member since `joinedAt`. */
export async function joinTeam(page: Page, team: string, joinedAt: string): Promise<void> {
  const me = (await (await page.request.get('/api/v1/auth/me', { headers: WEB })).json()) as {
    id: string
  }
  if (
    ![me.id, team].every((id) => /^[0-9a-f-]{36}$/.test(id)) ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(joinedAt)
  ) {
    throw new Error('joinTeam: refusing a malformed argument')
  }
  const out = psql(
    `insert into workspace_members (workspace_id, user_id, role, joined_at) ` +
      `values ('${team}', '${me.id}', 'member', '${joinedAt}')`,
  )
  if (!out.includes('INSERT 0 1')) throw new Error(`joinTeam: not joined: ${out}`)
}

/**
 * Moves a thing in time, in the database: made at `made`, and its last change at `changed`. With
 * `unsigned`, that change is as a version before wrote it: who changed it is not said.
 */
export function writtenAt(
  table: 'tasks' | 'notes' | 'meetings',
  id: string,
  { made, changed, unsigned = false }: { made: string; changed: string; unsigned?: boolean },
): void {
  const whole = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/
  if (!/^[0-9a-f-]{36}$/.test(id) || ![made, changed].every((at) => whole.test(at))) {
    throw new Error('writtenAt: refusing a malformed argument')
  }
  const signed = unsigned ? '' : `, changed_by_at = '${changed}'`
  const out = psql(
    `update ${table} set created_at = '${made}', updated_at = '${changed}'${signed} where id = '${id}'; ` +
      `update events set occurred_at = case when type = 'created' then '${made}'::timestamptz ` +
      `else '${changed}'::timestamptz end where object_id = '${id}'`,
  )
  if (!out.includes('UPDATE 1')) throw new Error(`writtenAt: no row updated: ${out}`)
}

/** A team made in the database, with the signed-in account as its owner; gives its id. */
export async function makeTeam(page: Page, name = 'Marsh Lane'): Promise<string> {
  const me = (await (await page.request.get('/api/v1/auth/me', { headers: WEB })).json()) as {
    id: string
    name: string | null
    workspaceId: string
  }
  if (me.name === null) await nameAccount(page, 'Robin Hale')
  const team = randomUUID()
  if (
    ![me.id, me.workspaceId].every((id) => /^[0-9a-f-]{36}$/.test(id)) ||
    !/^[\p{L}\p{N} ]+$/u.test(name)
  ) {
    throw new Error('makeTeam: refusing a malformed argument')
  }
  const out = psql(
    `insert into workspaces (id, kind, name, color, moved_at) values ('${team}', 'team', '${name}', 'teal', now()); ` +
      `insert into workspace_members (workspace_id, user_id, role) values ('${team}', '${me.id}', 'owner'); ` +
      // Its Inbox, as the account's own was made.
      `insert into projects (id, workspace_id, name, color, initials, rank, is_inbox) ` +
      `select '${randomUUID()}', '${team}', name, color, initials, rank, true from projects ` +
      `where workspace_id = '${me.workspaceId}' and is_inbox`,
  )
  if (out.match(/INSERT 0 1/g)?.length !== 3) throw new Error(`makeTeam: not made: ${out}`)
  return team
}

/** The app's own picker: a press on the trigger, then a press on the item. */
export async function pickOne(
  where: Page | Locator,
  label: string,
  choice: string | RegExp,
): Promise<void> {
  const page = 'page' in where ? where.page() : where
  const trigger = where.getByRole('button', { name: new RegExp(`^${label}`) })
  await trigger.click()
  // A choice of one is a radio; a menu of actions has plain items.
  await page
    .getByRole('menuitemradio', { name: choice })
    .or(page.getByRole('menuitem', { name: choice }))
    .click()
  // The menu hands focus back to its trigger a moment after it closes. Under load that lands
  // after the caller has moved on into a field, so its keystrokes go to the trigger. Return only
  // once the hand-back has happened, or once there is no trigger, for a pick that takes its own
  // control away. A trigger counted a moment ago may be gone when asked about, so the question
  // is short and the next poll counts again.
  await expect
    .poll(
      async () =>
        (await trigger.count()) === 0 ||
        (await trigger
          .evaluate((el) => el === document.activeElement, undefined, { timeout: 250 })
          .catch(() => false)),
    )
    .toBe(true)
}

/** Holds every GET matching `url` for a while, so whatever waits on that read waits visibly. */
export async function slowReads(page: Page, url: string, ms = 400): Promise<void> {
  await page.route(url, async (r) => {
    if (r.request().method() === 'GET') await new Promise((done) => setTimeout(done, ms))
    await r.continue()
  })
}

/**
 * Makes a project as a person does: New project on the overview, a name, Enter. Ends on the new
 * project's page.
 */
export async function newProject(page: Page, name: string): Promise<void> {
  if (new URL(page.url()).pathname !== '/projects') await page.goto('/projects')
  await page.getByRole('main').getByRole('link', { name: 'New project' }).click()
  const created = page.waitForResponse(
    (r) =>
      r.request().method() === 'POST' && r.ok() && new URL(r.url()).pathname === '/api/v1/projects',
  )
  const field = page.getByRole('textbox', { name: 'Name', exact: true })
  await field.fill(name)
  await field.press('Enter')
  await created
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()
}

/** A project made over the API, for tests whose subject is what comes next. */
export async function makeProject(page: Page, name: string): Promise<string> {
  const res = await page.request.post('/api/v1/projects', { headers: WEB, data: { name } })
  expect(res.ok(), `makeProject: ${res.status()}`).toBe(true)
  return ((await res.json()) as { id: string }).id
}

export async function makeTask(
  page: Page,
  projectId: string,
  title: string,
  /** Fields to set after creating it: the create body takes only a title and a parent. */
  patch: Record<string, unknown> = {},
  parentId: string | null = null,
): Promise<string> {
  const res = await page.request.post('/api/v1/tasks', {
    headers: WEB,
    data: { projectId, title, parentId },
  })
  expect(res.ok(), `makeTask: ${res.status()}`).toBe(true)
  const id = ((await res.json()) as { id: string }).id
  if (Object.keys(patch).length > 0) {
    const done = await page.request.patch(`/api/v1/tasks/${id}`, { headers: WEB, data: patch })
    expect(done.ok(), `makeTask patch: ${done.status()}`).toBe(true)
  }
  return id
}

/** One task's own address. */
const TASK_URL = /\/api\/v1\/tasks\/[^/?]+$/

/** A move: a PATCH of a task that says where it lands. Tests that count moves share this. */
export const isMove = (r: Request): boolean =>
  r.method() === 'PATCH' &&
  TASK_URL.test(r.url()) &&
  'parentId' in ((r.postDataJSON() as object | null) ?? {})

/** Waits for a move the server accepted. */
export const taskMoved = (page: Page) => page.waitForResponse((r) => isMove(r.request()) && r.ok())

/** Records every move request the page sends, so a test can assert that none was. */
export function recordMoves(page: Page): string[] {
  const moves: string[] = []
  page.on('request', (r) => {
    if (isMove(r)) moves.push(r.url())
  })
  return moves
}

/** Answers every move with `handler`, letting other requests to a task through. */
export async function routeMoves(
  page: Page,
  handler: (route: Route) => Promise<void> | void,
): Promise<() => Promise<void>> {
  const route = (r: Route) => (isMove(r.request()) ? handler(r) : r.fallback())
  await page.route(TASK_URL, route)
  return () => page.unroute(TASK_URL, route)
}

/**
 * Opens a project's page and waits for the task list, not for a row: a project whose only task is
 * finished renders no rows at all, and waiting for one would hang.
 */
export async function openTree(page: Page, projectId: string): Promise<void> {
  const listed = page.waitForResponse((r) => {
    const url = new URL(r.url())
    return (
      r.request().method() === 'GET' &&
      url.pathname === '/api/v1/tasks' &&
      url.searchParams.get('projectId') === projectId
    )
  })
  await page.goto(`/projects/${projectId}`)
  await listed
}

/** Makes a project through the UI and lands on its page. */
export async function startProject(page: Page, name = 'P'): Promise<string> {
  await page
    .getByRole('navigation', { name: 'Modules' })
    .getByRole('link', { name: 'Projects' })
    .click()
  await newProject(page, name)
  await openProject(page, name)
  return page.url()
}

/**
 * Builds a tree through the API. `spec` lists titles with the title of their parent, in creation
 * order; `where` takes a project id or a project page's url. Returns the ids by title.
 *
 * Given a URL it then loads that page and waits for every row: the rows were written behind the
 * app's back, so asserting before the reload would race the fixture.
 */
export async function seedTasks(
  page: Page,
  where: string,
  spec: [title: string, parent: string | null][],
): Promise<Map<string, string>> {
  const isUrl = where.includes('/')
  const projectId = isUrl ? where.split('/').pop()! : where
  const ids = new Map<string, string>()
  for (const [title, parent] of spec) {
    ids.set(title, await makeTask(page, projectId, title, {}, parent ? ids.get(parent)! : null))
  }
  if (isUrl) {
    await page.goto(where)
    await expect(page.getByRole('listitem')).toHaveCount(spec.length)
  }
  return ids
}

/** A task as the server lists it. */
export type ServerTask = {
  id: string
  title: string
  status: string
  parentId: string | null
  scheduledOn: string | null
  dueAt: string | null
  notes: string | null
}

/** What the server holds for a project's tasks, read fresh. */
export async function serverTasks(page: Page, projectId: string): Promise<ServerTask[]> {
  const res = await page.request.get(`/api/v1/tasks?projectId=${projectId}`)
  return ((await res.json()) as { tasks: ServerTask[] }).tasks
}

/** One task the server holds, by id or by title, read fresh. */
export async function serverTask(page: Page, projectId: string, key: string): Promise<ServerTask> {
  const task = (await serverTasks(page, projectId)).find((t) => t.id === key || t.title === key)
  expect(task, `task ${key} on the server`).toBeDefined()
  return task!
}

/**
 * A reading item made over the API: created as a link or a book, then given whatever else `patch`
 * holds (a project, a title, an author, a plan), which the create body does not take.
 */
export async function makeReading(
  page: Page,
  create: { kind: 'link'; url: string } | { kind: 'book'; title: string },
  patch: Record<string, unknown> = {},
): Promise<string> {
  const res = await page.request.post('/api/v1/reading', { headers: WEB, data: create })
  expect(res.status(), `makeReading: ${await res.text()}`).toBe(201)
  const id = ((await res.json()) as { id: string }).id
  if (Object.keys(patch).length > 0) {
    const done = await page.request.patch(`/api/v1/reading/${id}`, { headers: WEB, data: patch })
    expect(done.ok(), `makeReading patch: ${done.status()}`).toBe(true)
  }
  return id
}

/** A PATCH to one task, as a response or the request behind it. */
const isTaskPatch = (r: { url: () => string; request: () => { method: () => string } }) =>
  r.request().method() === 'PATCH' && /\/tasks\/[^/]+$/.test(r.url())

/** Waits for a task PATCH the server accepted. */
export const taskPatched = (page: Page) => page.waitForResponse((r) => isTaskPatch(r) && r.ok())

/** Waits for the server's answer to a PATCH under `/api/v1/<path>`, accepted or not. */
export const patchAnswered = (page: Page, path: string) =>
  page.waitForResponse(
    (r) =>
      r.request().method() === 'PATCH' && new URL(r.url()).pathname.startsWith(`/api/v1/${path}`),
  )

/** The server's view of a project's tree, as title -> parent title (null for a root). */
export async function serverParents(
  page: Page,
  where: string,
): Promise<Record<string, string | null | undefined>> {
  const projectId = where.includes('/') ? where.split('/').pop()! : where
  const res = await page.request.get(`/api/v1/tasks?projectId=${projectId}`)
  const { tasks } = (await res.json()) as {
    tasks: { id: string; title: string; parentId: string | null }[]
  }
  const title = new Map(tasks.map((t) => [t.id, t.title]))
  return Object.fromEntries(tasks.map((t) => [t.title, t.parentId ? title.get(t.parentId) : null]))
}

/**
 * Opens a tree row's detail the keyboard way. A click on the handle does not open it (it starts a
 * drag), so Enter on the focused handle is the way in.
 */
export async function openDetail(page: Page, title: string): Promise<void> {
  await page.getByRole('button', { name: `Task: ${title}`, exact: true }).focus()
  await page.keyboard.press('Enter')
}

/** What the server reports for the Movement panel and the project banner, in its own words. */
export async function movementOf(page: Page): Promise<ProjectMovementResponse[]> {
  const res = await page.request.get('/api/v1/tasks?view=movement')
  return ((await res.json()) as { projects: ProjectMovementResponse[] }).projects
}

/**
 * The header every write from the app carries. The API refuses a write without it (the CSRF
 * guard), so a test that posts over `page.request` has to send it too.
 */
export const WEB = { 'x-ctws-client': 'web' }

/**
 * Makes one of anything over the API and hands back what the server said. It throws on a refusal:
 * a fixture that failed quietly turns the real assertion into a mystery about an empty page.
 */
export async function apiPost<T = { id: string } & Record<string, string>>(
  page: Page,
  path: string,
  data: Record<string, unknown>,
): Promise<T> {
  const res = await page.request.post(`/api/v1${path}`, { headers: WEB, data })
  if (!res.ok()) throw new Error(`${path}: ${res.status()} ${await res.text()}`)
  // A write that answers with no body (204, such as a link) hands back nothing to read.
  if (res.status() === 204) return {} as T
  return (await res.json()) as T
}

/**
 * How far the page can be scrolled sideways. Both the document and the body: a layout can overflow
 * one and not the other, depending on which element the offending rule sits on.
 */
export async function sidewaysScroll(page: Page): Promise<{ doc: number; body: number }> {
  return page.evaluate(() => ({
    doc: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    body: document.body.scrollWidth - document.body.clientWidth,
  }))
}

/** The account's zone, as the server holds it. */
export async function accountZone(page: Page): Promise<string> {
  const me = await page.request.get('/api/v1/auth/me', { headers: WEB })
  return ((await me.json()) as { timezone: string }).timezone
}

/** Today, in `timeZone`. */
export const dayInZone = (timeZone: string) => new Date().toLocaleDateString('en-CA', { timeZone })

/**
 * A meeting at `hhmm` today on the account's clock, agreed in `zone`, which may be another one, so
 * the same instant is a different wall time where it was agreed.
 */
export async function meetingToday(
  page: Page,
  title: string,
  hhmm: string,
  zone: string,
  durationMinutes = 30,
  joinUrl: string | null = null,
): Promise<void> {
  const account = await accountZone(page)
  const [y, m, d] = dayInZone(account).split('-').map(Number) as [number, number, number]
  const [hh, mm] = hhmm.split(':').map(Number) as [number, number]
  const instant = new TZDate(y, m - 1, d, hh, mm, 0, 0, account)
  const startsLocal = format(new TZDate(instant.getTime(), zone), "yyyy-MM-dd'T'HH:mm")
  const res = await page.request.post('/api/v1/meetings', {
    headers: WEB,
    data: { title, startsLocal, timeZone: zone, durationMinutes, ...(joinUrl ? { joinUrl } : {}) },
  })
  expect(res.ok(), await res.text()).toBe(true)
}

/**
 * Holds a list's first read until the returned `release` is called. The read is sent at once, so
 * its answer is the list as it was before whatever the test then writes: the stale answer that a
 * refetch after the write must not be handed (`refreshAfterWrites`).
 */
export async function holdFirstRead(page: Page, url: string): Promise<() => void> {
  let release!: () => void
  const held = new Promise<void>((r) => (release = r))
  let first = true
  await page.route(url, async (route) => {
    if (route.request().method() !== 'GET' || !first) return route.continue()
    first = false
    const response = await route.fetch()
    await held
    await route.fulfill({ response })
  })
  return release
}

/**
 * The colour an element's background really paints, and how its text reads on it: every
 * background from the element up to the page, composited in order, so a translucent layer (hover,
 * select) counts as the colour it makes on its plane rather than as itself. Luminance is WCAG 2.1's.
 */
function paint(target: Locator): Promise<{ text: number; behind: number }> {
  return target.evaluate((el) => {
    type Rgba = { r: number; g: number; b: number; a: number }
    const rgba = (c: string): Rgba => {
      const n = c.match(/[\d.]+/g)!.map(Number)
      return { r: n[0]!, g: n[1]!, b: n[2]!, a: n[3] ?? 1 }
    }
    const over = (top: Rgba, under: Rgba): Rgba => ({
      r: top.r * top.a + under.r * (1 - top.a),
      g: top.g * top.a + under.g * (1 - top.a),
      b: top.b * top.a + under.b * (1 - top.a),
      a: 1,
    })
    const layers: Rgba[] = []
    for (let n: Element | null = el; n; n = n.parentElement) {
      const bg = rgba(getComputedStyle(n).backgroundColor)
      if (bg.a > 0) layers.push(bg)
    }
    let behind: Rgba = { r: 255, g: 255, b: 255, a: 1 }
    for (const layer of layers.reverse()) behind = over(layer, behind)
    const text = over(rgba(getComputedStyle(el).color), behind)
    const lum = ({ r, g, b }: Rgba) => {
      const ch = (v: number) => {
        const c = v / 255
        return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
      }
      return 0.2126 * ch(r) + 0.7152 * ch(g) + 0.0722 * ch(b)
    }
    return { text: lum(text), behind: lum(behind) }
  })
}

/** WCAG 2.1 contrast of an element's text against what is really behind it. */
export async function textContrast(target: Locator): Promise<number> {
  const { text, behind } = await paint(target)
  const [hi, lo] = [text, behind].sort((a, b) => b - a) as [number, number]
  return (hi + 0.05) / (lo + 0.05)
}

/** Relative luminance of the background an element really paints. */
export async function surfaceLuminance(target: Locator): Promise<number> {
  return (await paint(target)).behind
}

/** Points at a lunar day in the grid, paging on by lunar month: `十二月` and `三十`. */
export async function pickLunarDay(page: Page, month: string, day: string) {
  for (let i = 0; i < 16; i++) {
    const cell = page.locator(`[data-cell="${month}${day}"]`)
    if (await cell.isVisible()) return cell.click()
    // The grid keeps the month it has until the next one's names arrive, so wait for the head to
    // move on: a click while it is still loading is not a second page.
    const next = page.getByRole('button', { name: 'Next lunar month' })
    const head = next.locator('..')
    const before = (await head.textContent()) ?? ''
    await next.click()
    await expect(head).not.toHaveText(before)
  }
  throw new Error(`no ${month}${day} within a year of the grid`)
}

/** Switches the picker to lunar and gives it a year. */
export async function lunarYear(page: Page, year: string) {
  await page
    .getByRole('radiogroup', { name: 'Which calendar' })
    .getByRole('radio', { name: 'Lunar' })
    .click()
  await page.getByRole('checkbox', { name: 'Year not known' }).uncheck()
  await page.getByRole('textbox', { name: 'Year' }).fill(year)
  // The grid moves to that year once the server has named its months; paging before then would be
  // undone when it does.
  await expect(page.locator(`[data-lunar-year="${year}"]`)).toBeVisible()
}

/**
 * Keys as the help names them in this browser: a space between keys pressed together, and an Apple
 * keyboard says ⌘ where others say Ctrl.
 * Asked of the page, so the expectation follows the machine the suite runs on.
 */
export async function keyAsShown(page: Page, keys: string): Promise<string> {
  const mac = await page.evaluate(() => /Mac|iPhone|iPad/.test(navigator.platform))
  const said = keys.replaceAll('+', ' ')
  return mac ? said.replace(/\bCtrl\b/g, '⌘').replace(/\bAlt\b/g, '⌥') : said
}

/**
 * A meeting's start as a person gives it: the day in the shared date picker, then the time, each
 * box left with Tab, which is when the picker reads what was typed.
 */
export async function fillStart(scope: Page | Locator, day: string, time?: string): Promise<void> {
  const date = scope.getByLabel('Date', { exact: true })
  await date.fill(day)
  await date.press('Tab')
  if (time === undefined) return
  const clock = scope.getByLabel('Start time')
  await clock.fill(time)
  await clock.press('Tab')
}

/**
 * The text in a Markdown editor, line by line, as it shows: the placeholder is not text.
 * Not `toHaveValue`: the editor is a CodeMirror view, not a text box. A mark the preview hides off
 * the cursor's line is not in it either; assert the stored text on the server where that matters.
 */
export async function editorText(editor: Locator): Promise<string> {
  return editor.evaluate((el) =>
    // The box standing in while the editor's code loads holds the same text.
    el instanceof HTMLTextAreaElement
      ? el.value
      : [...el.querySelectorAll('.cm-line')]
          .map((line) => {
            const copy = line.cloneNode(true) as HTMLElement
            copy.querySelectorAll('.cm-placeholder').forEach((p) => p.remove())
            return copy.textContent ?? ''
          })
          .join('\n'),
  )
}

/**
 * Holds the first write of a note on its way out, as a slow line does; the ones after it go
 * straight through. `sent` once it is on its way, `landed` once it has been answered.
 */
export async function holdFirstSave(page: Page) {
  let release = () => {}
  const held = new Promise<void>((r) => (release = r))
  let onSent = () => {}
  const sent = new Promise<void>((r) => (onSent = r))
  let onLanded = () => {}
  const landed = new Promise<void>((r) => (onLanded = r))
  let first = true
  await page.route(/\/api\/v1\/notes(\/[^/]+)?$/, async (route) => {
    const request = route.request()
    if (!first || !['PATCH', 'POST'].includes(request.method())) return route.fallback()
    first = false
    onSent()
    await held
    await route.fallback()
    // Never answered, when its page goes first.
    void request.response().then(onLanded, () => {})
  })
  return { sent, release, landed }
}

/**
 * The app at `to` behind a slow line of its own: the first write of a note is never answered, and
 * `saves` are the bodies of all that arrived, in order. The line is outside the browser, where what
 * a page sends as it goes can be seen; `page.route` holds a request inside it. After
 * `holdAccount`, nor is a read of the account. `deliverHeld` lets the first write arrive after
 * all, late, as one called back by its page can, and answers its status.
 */
export async function slowLine(to: string) {
  const saves: string[] = []
  let accountHeld = false
  let deliverHeld: () => Promise<number> = () => Promise.reject(new Error('nothing is held'))
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const body = Buffer.concat(chunks)
      const savesText =
        (req.method === 'PATCH' && /^\/api\/v1\/notes\/[^/]+$/.test(req.url ?? '')) ||
        (req.method === 'PUT' && /^\/api\/v1\/notes\/days\/[^/]+$/.test(req.url ?? ''))
      if (savesText)
        if (saves.push((JSON.parse(body.toString()) as { body: string }).body) === 1) {
          deliverHeld = () =>
            new Promise((done, failed) => {
              const late = http.request(
                new URL(req.url ?? '/', to),
                { method: req.method, headers: req.headers },
                (answer) => {
                  answer.on('end', () => done(answer.statusCode ?? 0))
                  // To the page too, if it still listens.
                  if (res.destroyed) return void answer.resume()
                  res.writeHead(answer.statusCode ?? 502, answer.headers)
                  answer.pipe(res)
                },
              )
              late.on('error', failed)
              late.end(body)
            })
          return
        }
      if (accountHeld && req.method === 'GET' && req.url === '/api/v1/auth/me') return
      const passed = http.request(
        new URL(req.url ?? '/', to),
        { method: req.method, headers: req.headers },
        (answer) => {
          res.writeHead(answer.statusCode ?? 502, answer.headers)
          answer.pipe(res)
        },
      )
      passed.on('error', () => res.destroy())
      passed.end(body)
    })
  })
  await new Promise<void>((ready) => server.listen(0, 'localhost', ready))
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    saves,
    deliverHeld: () => deliverHeld(),
    holdAccount: () => {
      accountHeld = true
    },
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

const changesAccount = (req: http.IncomingMessage) =>
  req.method === 'PATCH' && req.url === '/api/v1/auth/me'

/**
 * A line to the server on which some requests take a while to arrive, and never do if the browser
 * gives them up first: a change to the account, unless `isLate` says others.
 */
export async function lateLine(to: string, isLate = changesAccount) {
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', () => {
      const pass = () => {
        if (res.destroyed) return
        const passed = http.request(
          new URL(req.url ?? '/', to),
          { method: req.method, headers: req.headers },
          (answer) => {
            res.writeHead(answer.statusCode ?? 502, answer.headers)
            answer.pipe(res)
          },
        )
        passed.on('error', () => res.destroy())
        passed.end(Buffer.concat(chunks))
      }
      setTimeout(pass, isLate(req) ? 500 : 0)
    })
  })
  await new Promise<void>((ready) => server.listen(0, 'localhost', ready))
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

/** How the answer to a write comes back: as the server gave it, as a gateway's 504, or cut off. */
export type Ending = 'answered' | '504' | 'cut'

/**
 * A line of its own for a tab, to be slow or cut. After `cutReads`, no read of a note or a task
 * comes back; after `holdWrite`, the next write lands and its answer waits for its `end`; after
 * `delayWrite`, the next one is on the way until `deliver`, which gives how it was answered.
 * Outside the browser: a `page.route` would put the test between a page that goes and its last
 * request, and drops it now and then.
 */
export async function cutLine(to: string) {
  let isCut = false
  let held: { landed: () => void; ended: Promise<Ending> } | null = null
  let delayed: { sent: () => void; go: Promise<void>; answered: (status: number) => void } | null =
    null
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = []
    req.on('data', (chunk: Buffer) => chunks.push(chunk))
    req.on('end', async () => {
      const isWritten =
        /^\/api\/v1\/(notes(\/days)?|tasks|projects\/[^/]+\/weeks)(\/[^/]+)?(\?.*)?$/.test(
          req.url ?? '',
        )
      const isRead = req.method === 'GET'
      if (isCut && isWritten && isRead) return void req.socket.destroy()
      const hold = isWritten && !isRead ? held : null
      if (hold) held = null
      const late = isWritten && !isRead ? delayed : null
      if (late) {
        delayed = null
        late.sent()
        await late.go
      }
      const passed = http.request(
        new URL(req.url ?? '/', to),
        { method: req.method, headers: req.headers },
        (answer) => {
          late?.answered(answer.statusCode ?? 502)
          const pass = (ending: Ending = 'answered') => {
            // The page that asked may be gone by now.
            if (res.destroyed || ending !== 'answered') answer.resume()
            if (res.destroyed) return
            if (ending === 'cut') return void res.destroy()
            if (ending === '504') return void res.writeHead(504).end()
            res.writeHead(answer.statusCode ?? 502, answer.headers)
            answer.pipe(res)
          }
          if (!hold) return pass()
          hold.landed()
          void hold.ended.then(pass)
        },
      )
      passed.on('error', () => res.destroy())
      passed.end(Buffer.concat(chunks))
    })
  })
  await new Promise<void>((ready) => server.listen(0, 'localhost', ready))
  return {
    url: `http://localhost:${(server.address() as AddressInfo).port}`,
    cutReads: (cut = true) => {
      isCut = cut
    },
    holdWrite: () => {
      const landed = gate()
      let end!: (how: Ending) => void
      held = { landed: landed.open, ended: new Promise((r) => (end = r)) }
      return { landed: landed.wait, end }
    },
    delayWrite: () => {
      const [sent, go] = [gate(), gate()]
      let answered!: (status: number) => void
      const answer = new Promise<number>((r) => (answered = r))
      delayed = { sent: sent.open, go: go.wait, answered }
      return {
        sent: sent.wait,
        deliver: () => {
          go.open()
          return answer
        },
      }
    },
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}

/** The ways a page goes before its pause is over, each leaving words written a moment ago. */
export const LEAVINGS = {
  reloaded: (page: Page) => page.reload(),
  closed: (page: Page) => page.close(),
}

/** The tab is put behind another one, as the page is told of it. */
export const hideTab = (page: Page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true })
    document.dispatchEvent(new Event('visibilitychange'))
  })

/** This tab is come back to: what it shows is read again. */
export const comeBack = (page: Page) =>
  page.evaluate(() => document.dispatchEvent(new Event('visibilitychange', { bubbles: true })))
/**
 * Come back to, and the read that starts is answered. One already on its way as the tab is come
 * back to is not asked for again, and may be from before the change: then it is come back to again.
 */
export async function comeBackAndRead(page: Page, read: RegExp) {
  await expect(async () => {
    const asked = page.waitForRequest((r) => r.method() === 'GET' && read.test(r.url()), {
      timeout: 1_000,
    })
    await comeBack(page)
    await (await asked).response()
  }).toPass()
}

/**
 * A note whose lines are broken in other places, at a phone's widths, where the space that ends a
 * line hangs over its edge and where it takes room; then Chinese, and words longer than a line.
 * Short enough that the editor draws all of it at once.
 */
export const WRAPS = [
  `${'ask and an is longer form we '.repeat(4)}ask and`,
  `${'the signed longer free '.repeat(7)}the signed`,
  '今天和房东谈了租约，下周五以前要把所有签好的表格交给他们，还要问一问 parking space 的价格和押金什么时候退。',
  `Filed under ${'Aufenthaltsgenehmigung'.repeat(3)} and ${'longname_'.repeat(6)} for now`,
].join('\n\n')

/** Something held back till the test lets it go: `wait` on one side, `open` on the other. */
export function gate(): { wait: Promise<void>; open: () => void } {
  let open!: () => void
  const wait = new Promise<void>((r) => (open = r))
  return { wait, open }
}

/** What a write for the account before says, in the page of that account. */
export const OTHER_ACCOUNT = 'Not saved: another account is signed in now.'

/**
 * Signs the browser in as someone else, as another tab does, and this page has not read it. They
 * have chosen nothing, unless `chosen` says what.
 * Returns the writes this page sends from then on, by how each was answered.
 */
export async function signInElsewhere(
  page: Page,
  chosen?: object,
): Promise<() => Promise<(number | undefined)[]>> {
  // The reads of a page just loaded are in: one of who is signed in, sent later, would be theirs.
  await page.waitForLoadState('networkidle')
  // Not signed out first: a read answered between the two would send the page to sign in.
  const other = await page.request.post('/api/v1/auth/register', {
    headers: WEB,
    data: { email: freshEmail(), password: PASSWORD, timezone: 'UTC' },
  })
  expect(other.status()).toBe(201)
  if (chosen) {
    const kept = await page.request.patch('/api/v1/auth/me', { headers: WEB, data: chosen })
    expect(kept.ok()).toBe(true)
  }
  const sent: Request[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET') sent.push(r)
  })
  return async () => {
    await allSeen(page)
    return Promise.all(sent.map(async (r) => (await r.response())?.status()))
  }
}

/** Waits until the test has seen all that the page has asked: one more, asked last, is back. */
export async function allSeen(page: Page): Promise<void> {
  const path = '/api/v1/auth/registration'
  const last = page.waitForResponse((r) => new URL(r.url()).pathname === path)
  await page.evaluate(async (at) => void (await fetch(at)), path)
  await last
}

/** Whether the browser asks before the page goes; it stays. */
export async function asksBeforeGoing(page: Page) {
  const asked = page.waitForEvent('dialog', { timeout: 5_000 })
  const going = page.reload({ timeout: 3_000 }).catch(() => null)
  const dialog = await asked
  expect(dialog.type()).toBe('beforeunload')
  await dialog.dismiss()
  await going
}

/** The page goes without the browser asking. */
export async function goesUnasked(page: Page) {
  const asked: string[] = []
  const answer = (d: Dialog) => {
    asked.push(d.type())
    void d.accept()
  }
  page.on('dialog', answer)
  await page.reload()
  page.off('dialog', answer)
  expect(asked).toEqual([])
}

/**
 * The page's clock starts at `now`, whatever the server's own says: it takes the present from what
 * the server says with the account. Before the page is opened. The server's own days are not moved.
 */
export async function serverSaysNow(page: Page, now: string): Promise<void> {
  await page.route('**/api/v1/auth/me', async (route) => {
    try {
      const answer = await route.fetch()
      await route.fulfill({
        response: answer,
        json: { ...(await answer.json()), now, clockPinned: true },
      })
    } catch {
      // Still on its way when the test ends: there is no page left to answer.
    }
  })
}

/** Opens the panel that edits the circles, from People's Circle filter. */
export async function editCircles(page: Page): Promise<void> {
  await page.getByRole('main').getByRole('button', { name: 'Circle', exact: true }).click()
  await page.getByRole('button', { name: 'Edit circles' }).click()
}

/** Where a meeting's page or its inspector shows `label`: its value, and what changes it. */
export const meetingValue = (scope: Page | Locator, label: string): Locator =>
  scope.getByRole('group', { name: label, exact: true })

/** The notes of the meeting on the page, the cursor in them once their editor is there. */
export async function meetingNotes(page: Page): Promise<Locator> {
  const notes = page.getByRole('region', { name: 'Notes', exact: true })
  await notes.locator('[data-markdown-editor] .cm-content').waitFor()
  const field = notes.getByRole('textbox', { name: 'Notes', exact: true })
  await field.focus()
  return field
}

/** Answers which of a repeating meeting's dates a change is for. */
export async function changeWhich(page: Page, which: string): Promise<void> {
  const ask = page.getByRole('dialog', { name: 'This meeting repeats. Change which?' })
  await ask.getByRole('radio', { name: which }).check()
  await ask.getByRole('button', { name: 'Change', exact: true }).click()
  await expect(ask).toHaveCount(0)
}

/** Writes another name over the one in the head of the thing on the page. */
export async function renameThing(page: Page, name: string): Promise<void> {
  const main = page.getByRole('main')
  await main.getByRole('heading', { level: 1 }).getByRole('button').click()
  const box = main.getByRole('textbox', { name: 'Name', exact: true })
  await box.fill(name)
  await box.press('Enter')
}

/** Opens the box of one value on a thing's page: where it is read, or where it is added. */
export async function openValue(page: Page, label: string): Promise<void> {
  const details = page.getByRole('main').getByRole('region', { name: 'Details' })
  const row = details.getByRole('group', { name: label, exact: true })
  const add = details.getByRole('button', { name: `Add ${label.toLowerCase()}`, exact: true })
  // On a phone what has no value yet is behind one row.
  const list = details.getByRole('button', { name: /^Add a detail/ })
  await row.or(add).or(list).first().waitFor()
  if ((await row.count()) > 0) return row.getByRole('button').last().click()
  if ((await add.count()) > 0) return add.click()
  await list.click()
  await page.getByRole('dialog').getByRole('button', { name: label, exact: true }).click()
}

/** Sets when the meeting on the page starts, on its own clock. */
export async function setMeetingTime(scope: Page | Locator, clock: string): Promise<void> {
  await meetingValue(scope, 'Time').getByRole('button').click()
  const page = 'page' in scope ? scope.page() : scope
  const window = page.getByRole('dialog', { name: 'Time', exact: true })
  await window.getByLabel('Start time').fill(clock)
  await window.getByLabel('Start time').press('Tab')
  await window.getByRole('button', { name: 'Set', exact: true }).click()
}

/** Moves the meeting on the page to another day. */
export async function setMeetingDay(page: Page, day: string): Promise<void> {
  await meetingValue(page, 'Day').getByRole('button').click()
  const box = page.getByLabel('Day, typed')
  await box.fill(day)
  await box.press('Enter')
}

/** A PNG drawn in the page: a square of two colours, so a crop of it is a picture. */
export async function photoFile(page: Page) {
  const base64 = await page.evaluate(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 240
    canvas.height = 160
    const g = canvas.getContext('2d')!
    g.fillStyle = '#4a7bd0'
    g.fillRect(0, 0, 240, 160)
    g.fillStyle = '#f2c9a0'
    g.fillRect(80, 30, 80, 100)
    return canvas.toDataURL('image/png').split(',')[1]!
  })
  return { name: 'me.png', mimeType: 'image/png', buffer: Buffer.from(base64, 'base64') }
}
