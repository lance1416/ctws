import { expect, test, type Page } from '@playwright/test'
import { TZDate } from '@date-fns/tz'
import { format } from 'date-fns'
import { addDaysYmd, dayOffset, weekdayFrom } from './days'
import {
  accountZone,
  apiPost,
  navLink,
  pickOne,
  registerFreshUser,
  WEB,
  fillStart,
  gate,
  holdFirstSave,
  LEAVINGS,
  WRAPS,
  changeWhich,
  meetingNotes,
  meetingValue,
  renameThing,
  setMeetingDay,
  setMeetingTime,
} from './helpers'

/**
 * The meetings module: an overview, and a page for each occurrence, where its values are changed; a
 * change to one that repeats reaches as far as is then chosen. A meeting is made here, in one form,
 * not from a square on the calendar. The answers that turn on what day it is are in meetings.pinned.spec.ts.
 */

const dialog = (page: Page) => page.getByRole('dialog', { name: 'New meeting' })
const title = (page: Page) => page.getByRole('main').getByRole('heading', { level: 1 })
const sidebar = (page: Page) => page.getByRole('navigation', { name: 'Meetings' })
const time = (page: Page) => meetingValue(page, 'Time')

/** `BYDAY`'s code for the weekday `day` falls on. */
const weekdayCode = (day: string) =>
  ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'][new Date(`${day}T12:00:00Z`).getUTCDay()]!

/** A meeting on the account's own clock, so the page's times are the times it was made at. */
async function meeting(page: Page, data: Record<string, unknown>) {
  return apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    timeZone: await accountZone(page),
    durationMinutes: 30,
    ...data,
  })
}

/** Every occurrence on `day`, as [title, start]. */
async function heldOn(page: Page, day: string) {
  const res = await page.request.get(`/api/v1/meetings?from=${day}&to=${day}`, { headers: WEB })
  return ((await res.json()) as { meetings: { title: string; startsLocal: string }[] }).meetings
    .map((m) => [m.title, m.startsLocal])
    .sort()
}

test('the icon bar reaches meetings, and the page says when there are none', async ({ page }) => {
  await registerFreshUser(page)
  await navLink(page, 'Meetings').click()
  await expect(page).toHaveURL(/\/meetings$/)
  await expect(page.getByRole('heading', { level: 1, name: 'Meetings' })).toBeAttached()
  await expect(page.getByRole('heading', { name: 'No meetings yet' })).toBeVisible()
})

test('a meeting is filled in once: title, time, zone, repeat and the people', async ({ page }) => {
  await registerFreshUser(page)
  const project = await apiPost(page, '/projects', { name: 'Job hunt' })
  const projectId = project.id
  await apiPost(page, '/people', { name: 'Ying Chen' })

  await page.goto('/meetings')
  await page.getByRole('main').getByRole('button', { name: 'New meeting' }).click()

  await dialog(page).getByLabel('Title').fill('Second interview')
  await fillStart(dialog(page), dayOffset(1))
  await dialog(page).getByLabel('Start time').fill('21:00')
  await pickOne(dialog(page), 'Time zone', /Toronto/)
  await pickOne(dialog(page), 'Length', '1h 30m')
  await pickOne(dialog(page), 'Repeats', 'Daily')
  await pickOne(dialog(page), 'Projects', 'Job hunt')
  await dialog(page).getByRole('button', { name: 'Add person' }).click()
  const attending = page.getByRole('dialog', { name: 'Attending', exact: true })
  await attending.getByRole('checkbox', { name: 'Ying Chen' }).check()
  await attending.getByRole('button', { name: 'Set', exact: true }).click()

  const made = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/api\/v1\/meetings$/.test(r.url()),
  )
  await dialog(page).getByRole('button', { name: 'Create' }).click()
  const body = (await made).request().postDataJSON() as Record<string, unknown>

  // One request carries the whole meeting, rather than an empty one filled in afterwards.
  expect(body).toMatchObject({
    title: 'Second interview',
    startsLocal: `${dayOffset(1)}T21:00`,
    timeZone: 'America/Toronto',
    durationMinutes: 90,
    rrule: 'FREQ=DAILY',
    projectId,
  })
  expect((body.attendeeIds as string[]).length).toBe(1)

  // It opens on the page of the thing just made, where its notes are written.
  await expect(dialog(page)).toHaveCount(0)
  await expect(page).toHaveURL(/\/meetings\/[0-9a-f-]{36}\?at=/)
  await expect(title(page)).toHaveText('Second interview')
  await expect(page.getByRole('main')).toContainText('Job hunt')
})

test('a repeating meeting is one row in the sidebar, and its page says how it repeats', async ({
  page,
}) => {
  // A sidebar that listed every occurrence would be all standup: it answers which meetings there
  // are, the calendar answers which day.
  await registerFreshUser(page)
  await meeting(page, {
    title: 'Standup',
    startsLocal: `${dayOffset(1)}T09:30`,
    durationMinutes: 15,
    rrule: 'FREQ=DAILY',
  })

  await page.goto('/meetings')
  const coming = sidebar(page).getByRole('region', { name: 'Coming' })
  await expect(coming.locator('[data-meeting-row]')).toHaveCount(1)
  await coming.getByRole('link', { name: /Standup/ }).click()
  await expect(title(page)).toHaveText('Standup')
  await expect(page.getByRole('main')).toContainText('Every day')
})

test('a repeat can be given an end date, and the series really stops there', async ({ page }) => {
  await registerFreshUser(page)
  const first = weekdayFrom(2, 7) // a Tuesday
  const last = addDaysYmd(first, 14)
  await page.goto('/meetings')
  await page.getByRole('main').getByRole('button', { name: 'New meeting' }).click()

  const form = dialog(page)
  await form.getByLabel('Title').fill('Weekly sync')
  await fillStart(form, first)
  await form.getByLabel('Start time').fill('09:00')
  await form.getByLabel('Location').fill('https://meet.example.test/abc')
  await pickOne(form, 'Repeats', 'Weekly on Tuesday')
  await form.getByLabel('Ends').fill(last)

  const made = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/api\/v1\/meetings$/.test(r.url()),
  )
  await form.getByRole('button', { name: 'Create' }).click()
  const body = (await made).request().postDataJSON() as { rrule: string; location: string }

  // The end is written in the same naive space as the start, at the end of the chosen day.
  expect(body.rrule).toBe(`FREQ=WEEKLY;BYDAY=TU;UNTIL=${last.replaceAll('-', '')}T235959Z`)
  expect(body.location).toBe('https://meet.example.test/abc')

  // The server agrees: three Tuesdays, not a fourth.
  const got = await page.request.get(`/api/v1/meetings?from=${first}&to=${addDaysYmd(last, 14)}`, {
    headers: WEB,
  })
  const days = ((await got.json()) as { meetings: { recurrenceId: string }[] }).meetings.map((m) =>
    m.recurrenceId.slice(0, 10),
  )
  expect(days).toEqual([first, addDaysYmd(first, 7), last])
})

test('a meeting with a link can be joined from its page; one in a room cannot', async ({
  page,
}) => {
  await registerFreshUser(page)
  const online = await meeting(page, {
    title: 'Standup',
    startsLocal: `${dayOffset(1)}T09:30`,
    location: 'https://meet.example.test/standup',
  })
  const room = await meeting(page, {
    title: 'In the room',
    startsLocal: `${dayOffset(1)}T14:00`,
    location: 'Acme HQ, 3F',
  })

  await page.goto(`/meetings/${online.meetingId}`)
  const join = page.getByRole('main').getByRole('link', { name: 'Join' })
  await expect(join).toHaveAttribute('href', 'https://meet.example.test/standup')

  // A room is not a link. Guessing would send you to a site that may be somebody else's.
  await page.goto(`/meetings/${room.meetingId}`)
  await expect(title(page)).toHaveText('In the room')
  await expect(meetingValue(page, 'Where')).toContainText('Acme HQ, 3F')
  await expect(page.getByRole('main').getByRole('link', { name: 'Join' })).toHaveCount(0)
})

test("a meeting opens on a page of its own, at the occurrence's own address", async ({ page }) => {
  await registerFreshUser(page)
  await meeting(page, { title: '周会', startsLocal: `${dayOffset(5)}T09:00` })

  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/meetings')
  await sidebar(page).getByRole('link', { name: /周会/ }).click()
  await expect(page).toHaveURL(new RegExp('/meetings/[0-9a-f-]{36}\\?at='))
  await expect(title(page)).toHaveText('周会')
  // A page, not a layer over a list.
  await expect(page.getByRole('dialog')).toHaveCount(0)

  // Each value beside its name.
  const [name, value] = await Promise.all(
    [time(page).getByText('Time', { exact: true }), time(page).getByText('09:00 to 09:30')].map(
      (el) => el.boundingBox(),
    ),
  )
  expect(name!.x + name!.width).toBeLessThanOrEqual(value!.x)
  expect(Math.abs(name!.y - value!.y)).toBeLessThan(12)
})

/** The project is named, so its colour is never alone. */
test('the overview lists what is coming on your clock, and a meeting names its project', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const project = await apiPost(page, '/projects', { name: '找工作' })
  const made = await meeting(page, {
    title: 'Second interview',
    startsLocal: `${dayOffset(1)}T14:00`,
    durationMinutes: 60,
    projectId: project.id,
  })
  await page.goto('/meetings')
  const coming = page.getByRole('main').getByRole('region', { name: 'Coming', exact: true })
  const row = coming.locator('[data-meeting]').filter({ hasText: 'Second interview' })
  await expect(row).toContainText('14:00')
  await row.click()
  await expect(page).toHaveURL(new RegExp(`/meetings/${made.meetingId}\\?at=`))
  await expect(meetingValue(page, 'Project').getByRole('link', { name: '找工作' })).toHaveAttribute(
    'href',
    `/projects/${project.id}`,
  )
})

test('backing out of "Change which?", or of a value, saves nothing', async ({ page }) => {
  await registerFreshUser(page)
  const day = dayOffset(1)
  const made = await meeting(page, {
    title: 'Weekly sync',
    startsLocal: `${day}T09:00`,
    rrule: `FREQ=WEEKLY;BYDAY=${weekdayCode(day)}`,
  })
  await page.goto(`/meetings/${made.meetingId}?at=${day}T09:00`)
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`)
  })
  await setMeetingTime(page, '10:00')
  const ask = page.getByRole('dialog', { name: 'This meeting repeats. Change which?' })
  await ask.getByRole('button', { name: 'Cancel' }).click()
  await expect(ask).toHaveCount(0)
  await expect(time(page)).toContainText('09:00 to 09:30')

  await title(page).getByRole('button').click()
  const name = page.getByRole('textbox', { name: 'Name', exact: true })
  await name.fill('Something else')
  await name.press('Escape')
  await expect(title(page)).toHaveText('Weekly sync')
  await expect(ask).toHaveCount(0)

  expect(writes).toEqual([])
  expect(await heldOn(page, day)).toEqual([['Weekly sync', `${day}T09:00`]])
})

test('a value the server refuses says so under it, and is there to try again', async ({ page }) => {
  await registerFreshUser(page)
  const made = await meeting(page, { title: 'Refused sync', startsLocal: `${dayOffset(1)}T09:00` })
  await page.goto(`/meetings/${made.meetingId}`)
  let down = true
  await page.route(`**/api/v1/meetings/${made.meetingId}`, (r) =>
    down && r.request().method() === 'PATCH'
      ? r.fulfill({ status: 503, json: { title: 'Down' } })
      : r.fallback(),
  )
  await page.getByRole('button', { name: 'Add where' }).click()
  const box = meetingValue(page, 'Where').getByRole('textbox')
  await expect(box).toBeFocused()
  await box.fill('Pier 4')
  await box.press('Enter')
  const line = page.getByRole('main').getByText('Not saved: Pier 4')
  await expect(line).toBeVisible()
  down = false
  await page.getByRole('button', { name: 'Try again to save Where' }).click()
  await expect(meetingValue(page, 'Where')).toContainText('Pier 4')
  await expect(line).toHaveCount(0)
})

test('a day and then a time, the day still on its way, are both kept', async ({ page }) => {
  await registerFreshUser(page)
  const made = await meeting(page, { title: 'Dentist', startsLocal: `${dayOffset(1)}T09:30` })
  await page.goto(`/meetings/${made.meetingId}`)
  const held = gate()
  let sent = 0
  await page.route(`**/api/v1/meetings/${made.meetingId}`, async (r) => {
    if (r.request().method() === 'PATCH' && sent++ === 0) await held.wait
    await r.fallback()
  })
  const day = dayOffset(3)
  await setMeetingDay(page, day)
  await setMeetingTime(page, '14:00')
  held.open()
  await expect.poll(() => heldOn(page, day)).toEqual([['Dentist', `${day}T14:00`]])
  await expect(time(page)).toContainText('14:00 to 14:30')
  await expect(page).toHaveURL(new RegExp(`at=${day}T14(%3A|:)00`))
})

test('a day taken back while a time is on its way leaves the time', async ({ page }) => {
  await registerFreshUser(page)
  const day = dayOffset(1)
  const made = await meeting(page, { title: 'Dentist', startsLocal: `${day}T09:30` })
  await page.goto(`/meetings/${made.meetingId}`)
  await setMeetingDay(page, dayOffset(3))
  await expect(page.locator('[data-toast]')).toContainText('Day changed')
  const held = gate()
  await page.route(`**/api/v1/meetings/${made.meetingId}`, async (r) => {
    if (r.request().method() === 'PATCH') await held.wait
    await r.fallback()
  })
  await setMeetingTime(page, '14:00')
  await page.getByRole('button', { name: 'Undo' }).click()
  held.open()
  await expect.poll(() => heldOn(page, day)).toEqual([['Dentist', `${day}T14:00`]])
  await expect(page).toHaveURL(new RegExp(`at=${day}T14(%3A|:)00`))
})

test('a value reads the same while the window that changes it is open', async ({ page }) => {
  await registerFreshUser(page)
  const ids: string[] = []
  for (const givenName of ['Ana', 'Ben', 'Chloe', 'Dan', 'Eve', 'Finn', 'Gil', 'Hana', 'Ivo'])
    ids.push((await apiPost<{ id: string }>(page, '/people', { givenName })).id)
  const made = await meeting(page, {
    title: 'Review',
    startsLocal: `${dayOffset(1)}T09:00`,
    attendeeIds: ids,
    rrule: 'FREQ=DAILY',
  })
  await page.goto(`/meetings/${made.meetingId}`)
  for (const name of ['Time', 'Repeat', 'Attending']) {
    const value = meetingValue(page, name)
    const change = value.getByRole('button', { name: new RegExp(`^(Change|${name}:)`) })
    await expect(change).toBeVisible()
    await expect(value.getByText('Loading')).toHaveCount(0)
    const read = async () => ({ text: await value.innerText(), box: await value.boundingBox() })
    const closed = await read()
    await change.click()
    const window = page.getByRole('dialog', { name, exact: true })
    await expect(window).toBeVisible()
    expect(await read(), name).toEqual(closed)
    await window.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(window).toHaveCount(0)
  }
})

test('nothing under a value moves while its box is open', async ({ page }) => {
  await registerFreshUser(page)
  const project = await apiPost<{ id: string }>(page, '/projects', {
    name: 'Applications to graduate programmes in Europe and in North America',
  })
  const made = await meeting(page, {
    title: 'Review',
    startsLocal: `${dayOffset(1)}T09:00`,
    location: 'https://meet.example.com/a-room-with-a-long-name/platform-review',
    projectId: project.id,
  })
  await page.goto(`/meetings/${made.meetingId}`)
  const under = meetingValue(page, 'Attending')
  await expect(under).toContainText('You')
  for (const name of ['Day', 'Time', 'Where', 'Project']) {
    const at = (await under.boundingBox())!.y
    const change = meetingValue(page, name).locator('[data-change]')
    await change.click()
    await expect(change).toHaveCount(0)
    expect((await under.boundingBox())!.y, name).toBe(at)
    await page.keyboard.press('Escape')
    await expect(change).toBeVisible()
    expect((await under.boundingBox())!.y, name).toBe(at)
  }
})

test('the people who were not saved are still picked when more are', async ({ page }) => {
  await registerFreshUser(page)
  const [ana, ben] = [
    await apiPost<{ id: string }>(page, '/people', { givenName: 'Ana' }),
    await apiPost<{ id: string }>(page, '/people', { givenName: 'Ben' }),
  ]
  const made = await meeting(page, { title: 'Review', startsLocal: `${dayOffset(1)}T09:00` })
  await page.goto(`/meetings/${made.meetingId}`)
  let isDown = true
  await page.route(`**/api/v1/meetings/${made.meetingId}`, (r) =>
    isDown && r.request().method() === 'PATCH'
      ? r.fulfill({ status: 503, json: { title: 'Down' } })
      : r.fallback(),
  )
  const attending = meetingValue(page, 'Attending')
  const pick = async (name: string) => {
    await attending.getByRole('button', { name: /^(Change|Attending)/ }).click()
    const window = page.getByRole('dialog', { name: 'Attending' })
    await window.getByRole('checkbox', { name }).check()
    await window.getByRole('button', { name: 'Set' }).click()
  }
  await pick('Ana')
  await expect(attending).toContainText('Not saved: Ana')
  isDown = false
  await pick('Ben')
  await expect(attending.getByRole('alert')).toHaveCount(0)
  await expect
    .poll(async () => {
      const res = await page.request.get(
        `/api/v1/meetings?from=${dayOffset(1)}&to=${dayOffset(1)}`,
        { headers: WEB },
      )
      const [m] = ((await res.json()) as { meetings: { attendees: { id: string }[] }[] }).meetings
      return m!.attendees.map((a) => a.id).sort()
    })
    .toEqual([ana.id, ben.id].sort())
})

test('a one-off meeting is moved on its page, asked nothing, and Undo takes it back', async ({
  page,
}) => {
  await registerFreshUser(page)
  const day = dayOffset(1)
  const made = await meeting(page, { title: 'One-off', startsLocal: `${day}T09:00` })
  await page.goto(`/meetings/${made.meetingId}`)
  await setMeetingTime(page, '11:00')
  await expect(time(page)).toContainText('11:00 to 11:30')
  await expect(page).toHaveURL(new RegExp(`/meetings/${made.meetingId}\\?at=${day}T11(%3A|:)00`))
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.locator('[data-toast]')).toContainText('Time changed')
  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(time(page)).toContainText('09:00 to 09:30')
  await expect(page).toHaveURL(new RegExp(`at=${day}T09(%3A|:)00`))
  expect(await heldOn(page, day)).toEqual([['One-off', `${day}T09:00`]])

  const next = dayOffset(2)
  await setMeetingDay(page, next)
  await expect(page).toHaveURL(new RegExp(`at=${next}T09(%3A|:)00`))
  await expect(time(page)).toContainText('09:00 to 09:30')
  expect(await heldOn(page, next)).toEqual([['One-off', `${next}T09:00`]])
})

test('this one and every one after, moved, is on the new series; Undo joins it again', async ({
  page,
}) => {
  await registerFreshUser(page)
  const start = dayOffset(-7)
  const made = await meeting(page, {
    title: 'Weekly',
    startsLocal: `${start}T09:00`,
    rrule: `FREQ=WEEKLY;BYDAY=${weekdayCode(start)}`,
  })
  const [next, after] = [dayOffset(7), dayOffset(14)]
  await page.goto(`/meetings/${made.meetingId}?at=${next}T09:00`)
  await setMeetingTime(page, '10:00')
  await changeWhich(page, 'This one and every one after')
  await expect(page).toHaveURL(new RegExp(`at=${next}T10(%3A|:)00`))
  await expect(time(page)).toContainText('10:00 to 10:30')
  await expect(page.getByText(/^This meeting was deleted/)).toHaveCount(0)
  expect(await heldOn(page, after)).toEqual([['Weekly', `${after}T10:00`]])

  await page.getByRole('button', { name: 'Undo' }).click()
  await expect(page).toHaveURL(new RegExp(`/meetings/${made.meetingId}\\?at=${next}T09(%3A|:)00`))
  await expect(time(page)).toContainText('09:00 to 09:30')
  await expect(page.getByText(/was deleted|No meeting on this date/)).toHaveCount(0)
  for (const day of [start, next, after])
    expect(await heldOn(page, day), day).toEqual([['Weekly', `${day}T09:00`]])
})

test('an occurrence that ends while it is being edited keeps the edit', async ({ page }) => {
  await registerFreshUser(page)
  const zone = await accountZone(page)
  // Begun ten minutes ago on the account's clock: under way while it is edited, over 25 minutes on.
  const startsLocal = format(new TZDate(Date.now() - 10 * 60_000, zone), "yyyy-MM-dd'T'HH:mm")
  const made = await meeting(page, { title: 'Standup', startsLocal, rrule: 'FREQ=DAILY' })
  await page.clock.install()
  await page.goto(`/meetings/${made.meetingId}?at=${startsLocal}`)
  await time(page).getByRole('button').click()
  await page.getByLabel('Start time').fill('23:45')
  // Past its end, the sidebar's row for the series becomes tomorrow's.
  await page.clock.fastForward('25:00')
  await expect(title(page)).toHaveText('Standup')
  await expect(page.getByLabel('Start time')).toHaveValue('23:45')
})

test('a held Enter on Delete the whole series does not also delete it', async ({ page }) => {
  await registerFreshUser(page)
  const day = dayOffset(1)
  const made = await meeting(page, {
    title: 'Keep me',
    startsLocal: `${day}T09:00`,
    rrule: `FREQ=WEEKLY;BYDAY=${weekdayCode(day)}`,
  })
  await page.goto(`/meetings/${made.meetingId}?at=${day}T09:00`)
  await page.getByRole('main').getByRole('button', { name: 'More', exact: true }).click()
  await page.getByRole('menuitem', { name: 'Delete the whole series…' }).focus()
  // Key repeat: the second Enter lands on whatever took focus when the question opened.
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alertdialog').getByRole('button', { name: 'Keep it' })).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(title(page)).toHaveText('Keep me')
  expect(await heldOn(page, day)).toEqual([['Keep me', `${day}T09:00`]])
})

test('renaming a series keeps the week that was moved on its own', async ({ page }) => {
  await registerFreshUser(page)
  const day = dayOffset(1)
  const later = addDaysYmd(day, 7)
  const made = await meeting(page, {
    title: 'Sync',
    startsLocal: `${day}T09:00`,
    rrule: `FREQ=WEEKLY;BYDAY=${weekdayCode(day)}`,
  })
  const moved = await page.request.patch(
    `/api/v1/meetings/${made.meetingId}/occurrences/${later}T09:00`,
    { headers: WEB, data: { startsLocal: `${later}T15:00` } },
  )
  expect(moved.ok(), await moved.text()).toBe(true)

  await page.goto(`/meetings/${made.meetingId}?at=${day}T09:00`)
  await renameThing(page, 'Sync, renamed')
  await changeWhich(page, 'The whole series')
  await expect(title(page)).toHaveText('Sync, renamed')

  await expect.poll(() => heldOn(page, later)).toEqual([['Sync, renamed', `${later}T15:00`]])
})

test('renaming the first half of a split series keeps its moved week and its end', async ({
  page,
}) => {
  await registerFreshUser(page)
  const day = dayOffset(1)
  const moved = addDaysYmd(day, 7)
  const split = addDaysYmd(day, 14)
  const made = await meeting(page, {
    title: 'Sync',
    startsLocal: `${day}T09:00`,
    rrule: `FREQ=WEEKLY;BYDAY=${weekdayCode(day)}`,
  })
  const edit = async (method: 'PATCH' | 'POST', path: string, data: object) => {
    const res = await page.request.fetch(`/api/v1/meetings/${made.meetingId}${path}`, {
      method,
      headers: WEB,
      data,
    })
    expect(res.ok(), await res.text()).toBe(true)
  }
  await edit('PATCH', `/occurrences/${moved}T09:00`, { startsLocal: `${moved}T15:00` })
  await edit('POST', '/successors', { from: `${split}T09:00`, title: 'Sync, later' })

  await page.goto(`/meetings/${made.meetingId}?at=${day}T09:00`)
  await renameThing(page, 'Sync, renamed')
  await changeWhich(page, 'The whole series')
  await expect(title(page)).toHaveText('Sync, renamed')

  await expect.poll(() => heldOn(page, moved)).toEqual([['Sync, renamed', `${moved}T15:00`]])
  expect(await heldOn(page, split)).toEqual([['Sync, later', `${split}T09:00`]])
})

test('going from one meeting to another does not leave the first on the page', async ({ page }) => {
  await registerFreshUser(page)
  const day = dayOffset(1)
  const far = addDaysYmd(day, 60)
  const alpha = await meeting(page, { title: 'Alpha', startsLocal: `${day}T09:00` })
  const bravo = await meeting(page, { title: 'Bravo', startsLocal: `${far}T09:00` })
  await page.goto(`/meetings/${alpha.meetingId}`)
  await expect(title(page)).toHaveText('Alpha')

  // Hold the read of Bravo's occurrence.
  let release = () => {}
  const held = new Promise<void>((r) => (release = r))
  await page.route(
    (url) => url.pathname.startsWith(`/api/v1/meetings/${bravo.meetingId}/occurrences/`),
    async (route) => {
      await held
      await route.continue()
    },
  )
  await page.evaluate((to) => {
    history.pushState(null, '', to)
    dispatchEvent(new PopStateEvent('popstate'))
  }, `/meetings/${bravo.meetingId}?at=${far}T09:00`)
  await expect(page).toHaveURL(new RegExp(`/meetings/${bravo.meetingId}`))
  await expect(page.getByRole('main').getByRole('heading', { name: 'Alpha' })).toHaveCount(0)
  release()
  await expect(title(page)).toHaveText('Bravo')
})

test('a meeting cannot be set to no start', async ({ page }) => {
  await registerFreshUser(page)
  const made = await meeting(page, { title: 'Somewhen', startsLocal: `${dayOffset(1)}T09:00` })
  await page.goto(`/meetings/${made.meetingId}`)
  await time(page).getByRole('button').click()
  const window = page.getByRole('dialog', { name: 'Time', exact: true })
  await window.getByLabel('Start time').fill('')
  await expect(window.getByRole('button', { name: 'Set', exact: true })).toBeDisabled()
})

test('this one and every one after is one write, and leaves the earlier ones as they were', async ({
  page,
}) => {
  await registerFreshUser(page)
  const start = dayOffset(-7)
  const made = await meeting(page, {
    title: 'Weekly',
    startsLocal: `${start}T09:00`,
    rrule: `FREQ=WEEKLY;BYDAY=${weekdayCode(start)}`,
  })
  const later = dayOffset(7)
  await page.goto(`/meetings/${made.meetingId}?at=${later}T09:00`)
  const writes: string[] = []
  page.on('request', (r) => {
    if (r.method() !== 'GET') writes.push(`${r.method()} ${new URL(r.url()).pathname}`)
  })
  await renameThing(page, 'Weekly, later')
  await changeWhich(page, 'This one and every one after')
  // The page is on the new series' first.
  await expect(title(page)).toHaveText('Weekly, later')
  await expect(page).not.toHaveURL(new RegExp(made.meetingId))
  expect(writes).toEqual([`POST /api/v1/meetings/${made.meetingId}/successors`])
  const first = await page.request.get(
    `/api/v1/meetings/${made.meetingId}/occurrences/${start}T09:00`,
    { headers: WEB },
  )
  expect(((await first.json()) as { title: string }).title).toBe('Weekly')
})

test('a task made from a meeting is among its connections', async ({ page }) => {
  await registerFreshUser(page)
  const project = await apiPost(page, '/projects', { name: 'Launch' })
  const made = await meeting(page, { title: 'Planning', startsLocal: `${dayOffset(1)}T09:00` })
  const task = await apiPost(page, '/tasks', {
    projectId: project.id,
    title: 'Send the launch brief',
    parentId: null,
  })
  await apiPost(page, '/relations', {
    from: { type: 'task', id: task.id },
    to: { type: 'meeting', id: made.meetingId },
  })
  await page.goto(`/meetings/${made.meetingId}`)
  const tasks = page
    .getByRole('region', { name: 'Connections' })
    .getByRole('group', { name: 'Tasks' })
  await expect(tasks).toContainText('Send the launch brief')
})

test('the repeat chosen follows a new start day, and the menu says which is chosen', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.goto('/meetings')
  await page.getByRole('main').getByRole('button', { name: 'New meeting' }).click()
  await dialog(page).getByLabel('Title').fill('Weekly sync')
  // A Tuesday, then the Thursday of that week: fixed days, so no run hangs on the clock.
  await fillStart(dialog(page), '2027-01-05')
  await dialog(page).getByLabel('Start time').fill('10:00')
  await pickOne(dialog(page), 'Repeats', 'Every other Tuesday')
  await fillStart(dialog(page), '2027-01-07')
  const repeats = dialog(page).getByRole('button', { name: /^Repeats/ })
  await expect(repeats).toHaveAccessibleName('Repeats: Every other Thursday')

  // The current choice is checked, for a screen reader too, not only marked "Current".
  await repeats.click()
  await expect(page.getByRole('menuitemradio', { name: 'Every other Thursday' })).toHaveAttribute(
    'aria-checked',
    'true',
  )
  await expect(page.getByRole('menuitemradio', { name: 'Daily' })).toHaveAttribute(
    'aria-checked',
    'false',
  )
  await page.keyboard.press('Escape')

  const made = page.waitForResponse(
    (r) => r.request().method() === 'POST' && /\/api\/v1\/meetings$/.test(r.url()),
  )
  await dialog(page).getByRole('button', { name: 'Create' }).click()
  const body = (await made).request().postDataJSON() as Record<string, unknown>
  expect(body.rrule).toBe('FREQ=WEEKLY;INTERVAL=2;BYDAY=TH')
})

test('notes emptied and left at once are saved empty, not brought back', async ({ page }) => {
  await registerFreshUser(page)
  const made = await apiPost<{ meetingId: string }>(page, '/meetings', {
    title: 'rust-analyzer sync',
    startsLocal: '2026-09-11T10:30',
    timeZone: 'Europe/London',
    durationMinutes: 30,
  })
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira Chen' })
  const note = await apiPost<{ id: string }>(page, '/notes', {
    title: null,
    body: `Ask [@Mira Chen](ctws://person/${mira.id}) about the proc-macro server.`,
    anchor: { type: 'meeting', id: made.meetingId, occurrenceId: '2026-09-11T10:30' },
  })
  const relationsOfMira = async () =>
    JSON.stringify(
      await (
        await page.request.get(`/api/v1/relations?type=person&id=${mira.id}`, { headers: WEB })
      ).json(),
    )
  expect(await relationsOfMira()).toContain(note.id)
  await page.goto(`/meetings/${made.meetingId}?at=2026-09-11T10:30`)
  await (await meetingNotes(page)).fill('')
  // At once, well inside the pause after which typing saves by itself.
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'PATCH' && r.url().endsWith(`/notes/${note.id}`) && r.ok(),
  )
  await navLink(page, 'Today').click()
  await saved
  const read = await page.request.get(`/api/v1/notes/${note.id}`, { headers: WEB })
  expect(((await read.json()) as { body: string }).body).toBe('')
  // Its mention went with its words.
  expect(await relationsOfMira()).not.toContain(note.id)
})

for (const [where, width] of [
  ['a desk', 1440],
  ['a phone', 390],
] as const)
  test(`a heading in the notes’ head reads as its words, and goes to it, on ${where}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 700 })
    await registerFreshUser(page)
    const made = await meeting(page, { title: 'Weekly sync', startsLocal: '2026-09-11T10:30' })
    await apiPost(page, '/notes', {
      title: null,
      body: `${'Said at length.\n\n'.repeat(40)}# H1 one **bold** [a](https://example.com/h1)\n\nEnd.`,
      anchor: { type: 'meeting', id: made.meetingId, occurrenceId: '2026-09-11T10:30' },
    })
    await page.goto(`/meetings/${made.meetingId}?at=2026-09-11T10:30`)
    await meetingNotes(page)
    await page.getByRole('button', { name: 'Go to a heading' }).click()
    await page.getByRole('menuitem', { name: 'H1 one bold a', exact: true }).click()
    await expect(page.locator('.cm-line', { hasText: /H1 one/ })).toBeInViewport()
  })

for (const [where, width] of [
  ['a desk', 1440],
  ['a phone', 390],
] as const)
  for (const [which, body] of [
    ['empty', ''],
    ['wrapping', WRAPS],
  ] as const)
    test(`nothing moves as the editor comes to ${which} notes, on ${where}`, async ({ page }) => {
      await page.setViewportSize({ width, height: 844 })
      await registerFreshUser(page)
      const made = await meeting(page, { title: 'Weekly sync', startsLocal: '2026-09-11T10:30' })
      if (body)
        await apiPost(page, '/notes', {
          title: null,
          body,
          anchor: { type: 'meeting', id: made.meetingId, occurrenceId: '2026-09-11T10:30' },
        })
      const editor = gate()
      await page.route(/MarkdownEditor/, async (route) => {
        await editor.wait
        await route.continue()
      })
      await page.goto(`/meetings/${made.meetingId}?at=2026-09-11T10:30`)
      const notes = page.getByRole('region', { name: 'Notes', exact: true })
      const connections = page.getByRole('region', { name: 'Connections' })
      await expect(notes).toBeVisible()
      await expect(connections).toBeVisible()
      await page.waitForTimeout(700)
      const places = async () => [(await notes.boundingBox())!, (await connections.boundingBox())!]
      const before = await places()
      editor.open()
      await expect(notes.locator('.cm-content')).toBeVisible()
      const after = await places()
      for (const [i, box] of after.entries())
        for (const side of ['x', 'y', 'width', 'height'] as const)
          expect(
            Math.abs(box[side] - before[i]![side]),
            `${['the notes', 'what is under them'][i]}, ${side}`,
          ).toBeLessThan(1)
    })

/** The notes of a meeting just made, empty, the cursor in them; and what the server has of them. */
async function writeNotes(page: Page) {
  const made = await meeting(page, { title: 'Weekly sync', startsLocal: '2026-09-11T10:30' })
  await page.goto(`/meetings/${made.meetingId}?at=2026-09-11T10:30`)
  await meetingNotes(page)
  return async () => {
    const read = await page.request.get('/api/v1/notes', { headers: WEB })
    return ((await read.json()) as { notes: { body: string }[] }).notes.map((n) => n.body)
  }
}

test('a slow save of a meeting’s notes does not lose the words written after it', async ({
  page,
}) => {
  await registerFreshUser(page)
  const save = await holdFirstSave(page)
  const kept = await writeNotes(page)
  await page.keyboard.type('One')
  await save.sent
  await page.keyboard.type(' two')
  // Longer than the pause it is saved after.
  await page.waitForTimeout(1200)
  save.release()
  await save.landed
  await expect.poll(kept).toEqual(['One two'])
})

test('a meeting’s notes left at once are kept', async ({ page }) => {
  await registerFreshUser(page)
  const kept = await writeNotes(page)
  await page.keyboard.type('One')
  await navLink(page, 'Today').click()
  await expect(page).toHaveURL(/today$/)
  await expect.poll(kept).toEqual(['One'])
})

for (const [how, leave] of Object.entries(LEAVINGS))
  test(`a page ${how} at once keeps a meeting’s notes, made once`, async ({ page }) => {
    await registerFreshUser(page)
    await writeNotes(page)
    await page.keyboard.type('One')
    const { request } = page.context()
    await leave(page)
    const kept = async () => {
      const read = await request.get('/api/v1/notes', { headers: WEB })
      return ((await read.json()) as { notes: { body: string }[] }).notes.map((n) => n.body)
    }
    await expect.poll(kept).toEqual(['One'])
    // A second one would have been sent by now.
    await new Promise((r) => setTimeout(r, 1200))
    expect(await kept()).toEqual(['One'])
  })

test('notes left before their save fails are said, kept, and saved by Try again', async ({
  page,
}) => {
  await registerFreshUser(page)
  let down = true
  await page.route(/\/api\/v1\/notes$/, (route) =>
    down && route.request().method() === 'POST'
      ? route.fulfill({ status: 503, json: { title: 'Down' } })
      : route.fallback(),
  )
  const kept = await writeNotes(page)
  await page.keyboard.type('One')
  await navLink(page, 'Today').click()
  const foot = page.locator('[data-toast]')
  await expect(foot).toContainText('Couldn’t save')
  await page.goBack()
  await expect(page.locator('[data-markdown-editor] .cm-content')).toHaveText('One')
  down = false
  await page.getByRole('button', { name: 'Try again' }).first().click()
  await expect.poll(kept).toEqual(['One'])
})

test('notes come back to while they are being made are one note', async ({ page }) => {
  await registerFreshUser(page)
  const save = await holdFirstSave(page)
  const kept = await writeNotes(page)
  await page.keyboard.type('One')
  await navLink(page, 'Today').click()
  await save.sent
  await page.goBack()
  const content = await meetingNotes(page)
  await expect(content).toHaveText('One')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' two')
  await page.waitForTimeout(1200)
  save.release()
  await save.landed
  await expect.poll(kept).toEqual(['One two'])
})

test('notes come back to during a save have the words being saved', async ({ page }) => {
  await registerFreshUser(page)
  const kept = await writeNotes(page)
  await page.keyboard.type('One')
  await expect.poll(kept).toEqual(['One'])
  await expect(page.getByText('Saved', { exact: true })).toBeVisible()
  const save = await holdFirstSave(page)
  await page.keyboard.type(' two')
  await navLink(page, 'Today').click()
  await save.sent
  await page.goBack()
  const content = await meetingNotes(page)
  await expect(content).toHaveText('One two')
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type(' three')
  save.release()
  await save.landed
  await expect.poll(kept).toEqual(['One two three'])
})

test('notes that will not be saved by themselves say so where they are written', async ({
  page,
}) => {
  await registerFreshUser(page)
  let down = true
  await page.route(/\/api\/v1\/notes$/, (route) =>
    down && route.request().method() === 'POST'
      ? route.fulfill({ status: 422, json: { title: 'Not taken today' } })
      : route.fallback(),
  )
  const kept = await writeNotes(page)
  await page.keyboard.type('One')
  const main = page.getByRole('main')
  await expect(main.getByRole('alert')).toContainText('Not taken today')
  await expect(page.locator('[data-markdown-editor] .cm-content')).toHaveText('One')
  down = false
  await main.getByRole('button', { name: 'Try again' }).click()
  await expect.poll(kept).toEqual(['One'])
  await expect(main.getByRole('alert')).toHaveCount(0)
})

test('a one-off meeting keeps its notes when its time changes', async ({ page }) => {
  await registerFreshUser(page)
  const day = dayOffset(1)
  const made = await meeting(page, { title: 'Design review', startsLocal: `${day}T10:00` })
  await apiPost(page, '/notes', {
    title: null,
    body: 'words that stay',
    anchor: { type: 'meeting', id: made.meetingId, occurrenceId: `${day}T10:00` },
  })
  await page.goto(`/meetings/${made.meetingId}`)
  await expect(page.getByRole('main')).toContainText('words that stay')
  await setMeetingTime(page, '10:30')
  await expect(time(page)).toContainText('10:30 to 11:00')
  await expect(page.getByRole('main')).toContainText('words that stay')
})

test('only this one is offered for what one meeting can have of its own', async ({ page }) => {
  await registerFreshUser(page)
  const day = dayOffset(1)
  const made = await meeting(page, {
    title: 'Weekly sync',
    startsLocal: `${day}T09:00`,
    rrule: `FREQ=WEEKLY;BYDAY=${weekdayCode(day)}`,
  })
  await page.goto(`/meetings/${made.meetingId}?at=${day}T09:00`)
  const ask = page.getByRole('dialog', { name: 'This meeting repeats. Change which?' })
  await setMeetingTime(page, '10:00')
  await expect(ask.getByRole('radio')).toHaveCount(3)
  await page.keyboard.press('Escape')
  await renameThing(page, 'Weekly catch-up')
  await expect(ask.getByRole('radio')).toHaveCount(2)
  await expect(ask.getByRole('radio', { name: 'Only this one' })).toHaveCount(0)
})

test('notes that cannot be read say so and are not asked for without end', async ({ page }) => {
  await registerFreshUser(page)
  const made = await meeting(page, { title: 'Unread', startsLocal: `${dayOffset(1)}T09:00` })
  let asked = 0
  await page.route('**/api/v1/notes?*', (route) => {
    asked++
    return route.fulfill({ status: 500, contentType: 'application/problem+json', body: '{}' })
  })
  await page.goto(`/meetings/${made.meetingId}`)
  await expect(page.getByRole('button', { name: 'Try again' }).first()).toBeVisible({
    timeout: 15_000,
  })
  // This date's notes and the whole series' are read apart, each asked for once more. The series'
  // may still be on its way: it asks for the parts of the series first.
  await expect.poll(() => asked, { timeout: 15_000 }).toBe(4)
  await page.waitForTimeout(3_000)
  expect(asked).toBe(4)
})

test('a meeting of another zone is on the day it is for the reader', async ({ page }) => {
  await registerFreshUser(page)
  const zone = await accountZone(page)
  const day = dayOffset(3)
  // Five in the morning in Kiritimati, the furthest east there is: the day before nearly anywhere.
  const made = await meeting(page, {
    title: 'Far call',
    startsLocal: `${day}T05:00`,
    timeZone: 'Pacific/Kiritimati',
  })
  const [year, month, date] = day.split('-').map(Number)
  const there = new TZDate(year!, month! - 1, date!, 5, 0, 'Pacific/Kiritimati')
  const here = new TZDate(there.getTime(), zone)
  await page.goto(`/meetings/${made.meetingId}`)
  await expect(page.getByRole('main')).toContainText(format(here, 'EEE, MMM d'))
})

test('a date the series no longer has says so, and its notes are still listed', async ({
  page,
}) => {
  await registerFreshUser(page)
  const day = dayOffset(1)
  const second = addDaysYmd(day, 7)
  const made = await meeting(page, {
    title: 'Weekly sync',
    startsLocal: `${day}T09:00`,
    rrule: `FREQ=WEEKLY;BYDAY=${weekdayCode(day)}`,
  })
  await apiPost(page, '/notes', {
    title: null,
    body: 'words of the second week',
    anchor: { type: 'meeting', id: made.meetingId, occurrenceId: `${second}T09:00` },
  })
  const changed = await page.request.patch(`/api/v1/meetings/${made.meetingId}`, {
    headers: WEB,
    data: { rrule: `FREQ=WEEKLY;INTERVAL=2;BYDAY=${weekdayCode(day)}` },
  })
  expect(changed.ok()).toBe(true)

  await page.goto(`/meetings/${made.meetingId}?at=${second}T09:00`)
  await expect(page.getByRole('heading', { name: 'No meeting on this date' })).toBeVisible()
  await page.goto(`/meetings/${made.meetingId}?at=${day}T09:00`)
  await expect(
    page
      .getByRole('region', { name: 'Other notes' })
      .getByRole('link', { name: /words of the second week/ }),
  ).toBeVisible()
})

test('the link Join opens is on the page, and Join changes with it', async ({ page }) => {
  await registerFreshUser(page)
  const made = await meeting(page, {
    title: 'Linked call',
    startsLocal: `${dayOffset(1)}T09:00`,
    joinUrl: 'https://meet.example.com/old-room',
  })
  await page.goto(`/meetings/${made.meetingId}`)
  const where = page.getByRole('group', { name: /^(Where|Link)$/ })
  await expect(where.getByRole('link')).toHaveAttribute('href', 'https://meet.example.com/old-room')
  await where.getByRole('button', { name: /^Change/ }).click()
  const box = where.getByRole('textbox')
  await expect(box).toHaveValue('https://meet.example.com/old-room')
  await box.fill('https://meet.example.com/new-room')
  await box.press('Enter')
  // Read, not opened: the href is what Join goes to.
  await expect(page.getByRole('main').getByRole('link', { name: 'Join' })).toHaveAttribute(
    'href',
    'https://meet.example.com/new-room',
  )
})

for (const width of [1440, 1024, 390]) {
  test(`at ${width}, a meeting’s description shows on its page and beside, apart from its notes`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await registerFreshUser(page)
    const at = '2026-09-11T10:30'
    const made = await apiPost<{ meetingId: string }>(page, '/meetings', {
      title: 'Contract review',
      startsLocal: at,
      timeZone: 'UTC',
      durationMinutes: 30,
      rrule: 'FREQ=WEEKLY;BYDAY=FR',
    })
    await apiPost(page, '/notes', {
      title: null,
      body: 'They agreed to the change.',
      anchor: { type: 'meeting', id: made.meetingId, occurrenceId: at },
    })
    const main = page.getByRole('main')
    await page.goto(`/meetings/${made.meetingId}?${new URLSearchParams({ at })}`)
    if (width === 390) {
      await main.getByRole('button', { name: /^Add a detail/ }).click()
      await page.getByRole('dialog').getByRole('button', { name: 'Description' }).click()
    } else await main.getByRole('button', { name: 'Add description' }).click()
    const box = main.getByRole('textbox', { name: 'Description' })
    await expect(box).toBeFocused()
    await box.fill('Bring the signed copy.\nAsk about the notice period.')
    // Esc saves it, as leaving it does.
    await box.press('Escape')
    await changeWhich(page, 'The whole series')

    const about = main.getByRole('region', { name: 'Description' })
    await expect(about).toContainText('Ask about the notice period.')
    await expect(main.getByRole('region', { name: 'Notes', exact: true })).toContainText(
      'They agreed to the change.',
    )
    // Of the meeting, so every date has it; the notes are of the one.
    const next = new URLSearchParams({ at: '2026-09-18T10:30' })
    await page.goto(`/meetings/${made.meetingId}?${next}`)
    await expect(about).toContainText('Bring the signed copy.')
    await expect(main.getByRole('region', { name: 'Notes', exact: true })).not.toContainText(
      'They agreed',
    )

    await page.goto(`/people?inspect=meeting:${made.meetingId}@${at}`)
    const beside = page.getByRole('complementary', { name: 'Inspector' })
    await expect(beside).toContainText('Bring the signed copy.')
    await expect(beside).toContainText('They agreed to the change.')
  })
}

for (const width of [1440, 390])
  test(`with no people yet, one is made for a new meeting and on its page, at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 844 })
    await registerFreshUser(page)
    await page.goto('/meetings')
    await page.getByRole('main').getByRole('button', { name: 'New meeting' }).first().click()
    const form = page.getByRole('dialog', { name: 'New meeting' })
    await form.getByLabel('Title').fill('Flat viewing')
    const plus = form.getByRole('button', { name: 'Add person' })
    const attending = page.getByRole('dialog', { name: 'Attending', exact: true })
    const people = () =>
      page.request
        .get('/api/v1/people', { headers: WEB })
        .then(async (r) => ((await r.json()) as { people: { name: string }[] }).people)
        .then((all) => all.map((p) => p.name).sort())

    // Left with Cancel, nobody is made.
    await plus.click()
    await expect(attending).toContainText('No people yet.')
    const find = attending.getByRole('searchbox', { name: 'Find a person' })
    await find.fill('Nobody Real')
    // Set makes nobody of words alone, with nobody else ticked either: it says what to do.
    await attending.getByRole('button', { name: 'Set', exact: true }).click()
    await expect(attending.getByRole('alert')).toHaveText(
      'Pick “Nobody Real” from the list, or clear it.',
    )
    await attending.getByRole('button', { name: 'New person “Nobody Real”' }).click()
    await attending.getByRole('button', { name: 'Cancel', exact: true }).click()
    await expect(attending).toHaveCount(0)
    await expect(plus).toBeFocused()
    expect(await people()).toEqual([])

    // Two at once: by a press, and by Enter where nobody is found.
    await plus.click()
    // The box stays where it opened, whatever is found, made or refused.
    const at = () => find.evaluate((el) => el.getBoundingClientRect().top)
    const opened = await at()
    await find.fill('Priya Shah')
    expect(await at()).toBeCloseTo(opened, 0)
    await attending.getByRole('button', { name: 'New person “Priya Shah”' }).click()
    await expect(attending.getByRole('checkbox', { name: 'Priya Shah' })).toBeChecked()
    await find.fill('Ben Okoro')
    await find.press('Enter')
    await expect(attending.getByRole('checkbox', { name: 'Ben Okoro' })).toBeChecked()
    // Refused, the window says so and keeps them; again, each is made once.
    let isDown = true
    await page.route('**/api/v1/people', (r) =>
      isDown && r.request().method() === 'POST'
        ? r.fulfill({ status: 503, json: { title: 'Down' } })
        : r.fallback(),
    )
    const set = attending.getByRole('button', { name: 'Set', exact: true })
    await set.click()
    await expect(attending.getByRole('alert')).toBeVisible()
    expect(await at()).toBeCloseTo(opened, 0)
    isDown = false
    await set.click()
    await expect(attending).toHaveCount(0)
    await expect(form.locator('[data-attending]')).toContainText('Priya Shah')
    await expect(form.locator('[data-attending]')).toContainText('Ben Okoro')
    expect(await people()).toEqual(['Ben Okoro', 'Priya Shah'])
    const made = page.waitForResponse(
      (r) => r.request().method() === 'POST' && /\/api\/v1\/meetings$/.test(r.url()),
    )
    await form.getByRole('button', { name: 'Create', exact: true }).click()
    const { meetingId } = (await (await made).json()) as { meetingId: string }

    await page.goto(`/meetings/${meetingId}`)
    const value = meetingValue(page, 'Attending')
    await value.getByRole('button', { name: /^(Change|Attending)/ }).click()
    await find.fill('Mira Holt')
    await attending.getByRole('button', { name: 'New person “Mira Holt”' }).click()
    await set.click()
    for (const name of ['Ben Okoro', 'Mira Holt', 'Priya Shah'])
      await expect(value.getByRole('link', { name })).toBeVisible()
    expect(await people()).toEqual(['Ben Okoro', 'Mira Holt', 'Priya Shah'])
  })

test('the window of who attends stays where it opened over a button low on a phone', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await registerFreshUser(page)
  for (const name of ['Ana Souza', 'Ben Okoro', 'Ying Chen', 'Mira Holt', 'Tom Reyes'])
    await apiPost(page, '/people', { name })
  await page.goto('/meetings')
  await page.getByRole('main').getByRole('button', { name: 'New meeting' }).first().click()
  const plus = page.getByRole('dialog', { name: 'New meeting' }).getByRole('button', {
    name: 'Add person',
  })
  await plus.click()
  const attending = page.getByRole('dialog', { name: 'Attending', exact: true })
  await expect(attending.getByRole('checkbox')).toHaveCount(5)
  const find = attending.getByRole('searchbox', { name: 'Find a person' })
  const box = () => find.evaluate((el) => el.getBoundingClientRect().top)
  const opened = await box()
  for (const words of ['Ana', 'Priya Shah', 'a']) {
    await find.fill(words)
    await expect(attending.getByRole('button', { name: `New person “${words}”` })).toBeVisible()
    expect(await box()).toBeCloseTo(opened, 0)
  }
  // Words that nobody is ticked for are not lost, and make nobody.
  await find.fill('')
  await attending.getByRole('checkbox', { name: 'Ana Souza' }).check()
  await find.fill('Priya')
  await attending.getByRole('button', { name: 'Set', exact: true }).click()
  await expect(attending.getByRole('alert')).toHaveText('Pick “Priya” from the list, or clear it.')
  await expect(find).toBeFocused()
  expect(await box()).toBeCloseTo(opened, 0)
  const all = await page.request.get('/api/v1/people', { headers: WEB })
  expect(((await all.json()) as { people: unknown[] }).people).toHaveLength(5)
  await find.fill('a')
  await expect(attending.getByRole('alert')).toHaveCount(0)
  await attending.getByRole('button', { name: 'New person “a”' }).click()
  await expect(attending.getByRole('checkbox')).toHaveCount(6)
  expect(await box()).toBeCloseTo(opened, 0)
  await attending.getByRole('button', { name: 'Set', exact: true }).click()
  await expect(attending).toHaveCount(0)
  await expect(page.locator('[data-attending]')).toContainText('Ana Souza')
})
