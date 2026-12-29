import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, makeProject, registerFreshUser, WEB } from './helpers'

/**
 * A page with a panel open beside it has 400 less: what is in it goes by its own width, not the
 * window's, so nothing is covered, pushed out or left with no room.
 */

/**
 * What on the page is drawn over something else, or out of its own box: pairs of neighbours in a
 * row that lie over each other, words past their box, and titles with next to no room.
 */
const faults = (page: Page) =>
  page.evaluate(() => {
    const main = document.querySelector('main')!
    const out: string[] = []
    const words = (el: Element) => (el.textContent ?? '').trim().slice(0, 24) || el.tagName
    const seen = (el: Element) => {
      const r = el.getBoundingClientRect()
      return r.width > 0 && r.height > 0
    }
    for (const row of main.querySelectorAll('*')) {
      if (row.closest('[role="dialog"], svg, .sr-only')) continue
      const how = getComputedStyle(row).display
      if (how !== 'flex' && how !== 'grid') continue
      const kids = [...row.children].filter(
        (c) => seen(c) && getComputedStyle(c).position === 'static' && !c.matches('.sr-only'),
      )
      for (const [i, a] of kids.entries())
        for (const b of kids.slice(i + 1)) {
          const [p, q] = [inked(a), inked(b)]
          if (
            Math.min(p.right, q.right) - Math.max(p.left, q.left) > 1 &&
            Math.min(p.bottom, q.bottom) - Math.max(p.top, q.top) > 1
          )
            out.push(`"${words(a)}" over "${words(b)}"`)
        }
    }
    /** Where its words and boxes are drawn, past its own box where nothing cuts them. */
    function inked(el: Element) {
      const r = el.getBoundingClientRect()
      const own = getComputedStyle(el)
      const box = { left: r.left, right: r.right, top: r.top, bottom: r.bottom }
      if (own.overflowX !== 'visible') return box
      const range = document.createRange()
      for (const t of texts(el)) {
        range.selectNodeContents(t)
        const w = range.getBoundingClientRect()
        const cut = cutter(t.parentElement!, el)
        if (w.width > 0) box.right = Math.max(box.right, Math.min(w.right, cut))
      }
      return box
    }
    function texts(el: Element) {
      const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
      const all: Text[] = []
      while (walk.nextNode()) all.push(walk.currentNode as Text)
      return all.filter((t) => !t.parentElement!.closest('.sr-only'))
    }
    function cutter(from: Element, to: Element) {
      for (let at: Element | null = from; at && at !== to; at = at.parentElement)
        if (getComputedStyle(at).overflowX !== 'visible') return at.getBoundingClientRect().right
      return Infinity
    }
    if (main.scrollWidth > main.clientWidth) out.push('the page scrolls sideways')
    // The panel lies over the page's own padding: past that, a block is under it.
    const end = main.getBoundingClientRect().right - parseFloat(getComputedStyle(main).paddingRight)
    for (const box of main.querySelectorAll('section, aside, button'))
      if (!box.closest('[role="dialog"]') && box.getBoundingClientRect().right > end + 1)
        out.push(`"${words(box)}" is under the panel`)
    for (const cut of main.querySelectorAll<HTMLElement>('.truncate')) {
      if (cut.closest('[role="dialog"], .sr-only') || !cut.textContent?.trim()) continue
      if (cut.scrollWidth > cut.clientWidth && cut.clientWidth < 40 && cut.offsetParent)
        out.push(`"${words(cut)}" has ${cut.clientWidth}`)
    }
    // A chip is one line high: its words on two are past it.
    for (const t of texts(main)) {
      const range = document.createRange()
      range.selectNodeContents(t)
      const at = t.parentElement!.getBoundingClientRect()
      if (at.width > 0 && range.getBoundingClientRect().height > at.height + 2)
        out.push(`"${words(t.parentElement!)}" is taller than its box`)
    }
    for (const box of main.querySelectorAll('section'))
      for (const t of texts(box)) {
        const range = document.createRange()
        range.selectNodeContents(t)
        const w = range.getBoundingClientRect()
        const at = box.getBoundingClientRect()
        if (w.width > 0 && Math.min(w.right, cutter(t.parentElement!, box)) > at.right + 1)
          out.push(`"${words(t.parentElement!)}" out of its block`)
      }
    return [...new Set(out)]
  })

const SHORT = {
  person: ['Lena', 'Fischer'],
  organisation: 'Northwind Trading Company',
  project: 'Job hunt',
  role: 'Engineering manager',
  subject: 'Onsite dates and who is in the panel',
}
const LONG: typeof SHORT = {
  person: ['Professor Aleksandra', 'Konstantinopoulou-Whitfield de Vasconcelos e Albuquerque'],
  organisation: 'Rijksinstituut voor Volksgezondheid en Milieu, Centre for Epidemiology',
  project: 'Replication of the 2019 longitudinal cohort study with the second wave of answers',
  role: 'Head of the longitudinal cohort studies programme',
  subject: 'Data sharing agreement for the 2019 cohort, second draft with the changes from legal',
}

/** A person, their organisation and a project, with something in each of their blocks. */
async function world(page: Page, names: typeof SHORT) {
  await registerFreshUser(page)
  const project = await makeProject(page, names.project)
  const northwind = await apiPost(page, '/organisations', {
    name: names.organisation,
    type: 'Company',
    city: 'London, United Kingdom',
    website: 'https://northwind.example/careers',
  })
  const res = await page.request.put('/api/v1/people/circles', {
    headers: WEB,
    data: { circles: [{ name: 'Former colleagues' }] },
  })
  const { circles } = (await res.json()) as { circles: { id: string }[] }
  const lena = await apiPost(page, '/people', {
    givenName: names.person[0]!,
    familyName: names.person[1]!,
    channels: [{ kind: 'email', value: 'lena.fischer@northwind.example' }],
    circleIds: [circles[0]!.id],
    projectIds: [project],
  })
  const roles = await page.request.put(`/api/v1/people/${lena.id}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: northwind.id, title: names.role }] },
  })
  expect(roles.ok(), await roles.text()).toBe(true)
  for (const [i, subject] of [names.subject, 'Portfolio review'].entries())
    await apiPost(page, '/communication', {
      direction: i ? 'received' : 'sent',
      channel: 'email',
      subject,
      body: 'Could we move to Wednesday?',
      occurredAt: '2020-12-11T10:00:00Z',
      projectId: project,
      ...(i ? {} : { awaitingReply: true, followUpOn: '2020-12-18' }),
      parties: [{ type: 'person', id: lena.id, role: i ? 'from' : 'to' }],
    })
  return {
    person: `/people/${lena.id}`,
    organisation: `/organisations/${northwind.id}`,
    project: `/projects/${project}`,
  }
}

for (const [length, names] of [
  ['', SHORT],
  [' with a long name', LONG],
] as const)
  for (const which of ['person', 'organisation', 'project'] as const)
    test(`the page of a ${which}${length} with Log a message open beside it, 1100 to 1600`, async ({
      page,
    }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      const at = await world(page, names)
      await page.goto(at[which])
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      for (const open of [false, true]) {
        if (open) {
          await page.locator('body').press('n')
          await page.keyboard.press('x')
          await expect(page.getByRole('dialog', { name: 'Log a message' })).toBeVisible()
        }
        for (const width of [1600, 1520, 1440, 1360, 1280, 1200, 1100]) {
          await page.setViewportSize({ width, height: 900 })
          await expect.poll(() => faults(page), `${which} at ${width}`).toEqual([])
        }
      }
    })

const open = async (page: Page, at: string, width: number) => {
  await page.setViewportSize({ width, height: 900 })
  await page.goto(at)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.locator('body').press('n')
  await page.keyboard.press('x')
  await expect(page.getByRole('dialog', { name: 'Log a message' })).toBeVisible()
}

test('what a page of 538, 698 and 858 beside the panel looks like', async ({ page }) => {
  const at = await world(page, SHORT)
  const main = page.getByRole('main')
  const box = async (l: Locator) => {
    const b = (await l.boundingBox())!
    return { ...b, right: b.x + b.width, bottom: b.y + b.height }
  }
  const name = main.getByRole('heading', { level: 1 })
  const edit = main.getByRole('link', { name: 'Edit', exact: true })
  const table = main.getByRole('region', { name: 'Communication', exact: true })
  const row = table.getByRole('listitem').filter({ hasText: SHORT.subject })
  const title = row.getByText(SHORT.subject)
  const state = row.getByText(/^Follow up was/).filter({ visible: true })
  const last = row.getByText('Dec 11, 2020').filter({ visible: true })

  // 538: the profile over the blocks, two across; the state a column; the actions under the name.
  await open(page, at.person, 1280)
  const contact = main.getByRole('region', { name: 'Contact' })
  const work = main.getByRole('region', { name: 'Work' })
  expect((await box(contact)).y).toBe((await box(work)).y)
  expect((await box(contact)).bottom).toBeLessThan((await box(table)).y)
  expect((await box(last)).y).toBeGreaterThan((await box(title)).y)
  expect((await box(state)).x).toBeGreaterThan((await box(title)).right)
  expect((await box(state)).y).toBeLessThan((await box(last)).y)
  expect((await box(edit)).y).toBeGreaterThan((await box(name)).bottom)

  // 698: the profile at the left; the state on the second line, at its end.
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(async () => (await box(contact)).right < (await box(table)).x).toBe(true)
  expect((await box(contact)).width).toBeCloseTo(279, 0)
  expect((await box(state)).y).toBeGreaterThan((await box(title)).y + 12)
  expect((await box(row)).right - (await box(state)).right).toBeLessThan(30)

  // Wide, the day and its year are one line in their own column.
  await page.setViewportSize({ width: 1840, height: 900 })
  await expect.poll(async () => (await box(last)).x > (await box(title)).right).toBe(true)
  expect((await box(last)).height).toBeLessThan(24)

  // So they are on Communication, where the state is whole too.
  for (const width of [1440, 1280]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/communication')
    const thread = main.locator('[data-thread]').filter({ hasText: SHORT.subject }).first()
    const day = thread.getByText('Dec 11, 2020').filter({ visible: true })
    expect((await box(day)).height).toBeLessThan(24)
    const chip = thread.getByText(/^Follow up was/).filter({ visible: true })
    expect((await box(chip)).right).toBeLessThanOrEqual((await box(thread)).right - 12)
  }

  // An organisation's page is one column there, its actions at the right of its name.
  await open(page, at.organisation, 1280)
  const log = main.getByRole('button', { name: /^Log a message N/ })
  expect((await box(log)).x).toBeGreaterThanOrEqual((await box(name)).right)
  const details = main.getByRole('region', { name: 'Details' })
  const connections = main.getByRole('region', { name: 'Connections' })
  expect((await box(connections)).y).toBeGreaterThan((await box(details)).bottom)
  await open(page, at.project, 1280)
  const awaiting = main.getByRole('region', { name: 'Awaiting reply' })
  const theirs = main.getByRole('region', { name: 'People' })
  await expect(theirs).toBeVisible()
  expect((await box(awaiting)).x).toBe((await box(theirs)).x)
  await page.setViewportSize({ width: 1440, height: 900 })
  await expect.poll(async () => (await box(awaiting)).y === (await box(theirs)).y).toBe(true)
})

test('a name that is cut has the actions under it and is whole in its title', async ({ page }) => {
  const at = await world(page, LONG)
  const main = page.getByRole('main')
  const name = main.getByRole('heading', { level: 1 })
  const whole = {
    person: LONG.person.join(' '),
    organisation: LONG.organisation,
    project: LONG.project,
  }
  // An organisation's name is never cut: it takes the lines it needs.
  await open(page, at.organisation, 1600)
  await expect(name).toHaveText(whole.organisation)
  expect(await name.evaluate((el) => el.scrollWidth <= el.clientWidth + 1)).toBe(true)
  for (const which of ['person', 'project'] as const) {
    await open(page, at[which], 1600)
    await expect(name).toHaveAttribute('title', whole[which])
    const action = main.getByRole('button', { name: 'More', exact: true })
    const [n, a] = [(await name.boundingBox())!, (await action.boundingBox())!]
    expect(a.y, which).toBeGreaterThan(n.y + n.height)
  }
  // On the project: the person in People and the subject awaiting a reply.
  await expect(main.getByTitle(whole.person)).toBeVisible()
  await expect(main.getByTitle(LONG.subject)).toBeVisible()
  // In People the name and where they work have the row to its end, the name the more of it, until
  // the row's ✕ is shown.
  const theirs = main.getByRole('region', { name: 'People' }).getByRole('listitem')
  const off = theirs.getByRole('button', { name: /^Remove/ })
  const [person, firm] = [theirs.getByTitle(whole.person), theirs.getByTitle(whole.organisation)]
  const [r, n, f] = await Promise.all(
    [theirs, person, firm].map(async (l) => (await l.boundingBox())!),
  )
  expect(r!.x + r!.width - f!.x - f!.width).toBeLessThanOrEqual(16)
  expect(n!.width).toBeGreaterThan(r!.width / 2)
  await theirs.hover()
  await expect(off).toHaveCSS('opacity', '1')
  const [end, x] = [(await firm.boundingBox())!, (await off.boundingBox())!]
  expect(x.x).toBeGreaterThanOrEqual(end.x + end.width)
  await page.goto(at.person)
  await expect(main.getByRole('link').getByTitle(LONG.subject)).toBeVisible()
  await expect(main.getByTitle(LONG.organisation)).toBeVisible()
  await page.goto(at.organisation)
  await expect(main.getByTitle(whole.person)).toBeVisible()

  // And in To, with room left beside it to type: one line.
  await open(page, at.organisation, 1280)
  const to = page.getByRole('combobox', { name: 'To' }).locator('..')
  expect((await to.boundingBox())!.height).toBeLessThanOrEqual(36)
})

test('on Communication beside a panel the state is on the second line, whole, at its end', async ({
  page,
}) => {
  const at = await world(page, SHORT)
  // As long as a day and a state get.
  const wide = {
    subject: 'Notice period',
    day: 'Nov 28, 2020',
    state: 'Follow up was Nov 30, 2020',
  }
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: wide.subject,
    occurredAt: '2020-11-28T10:00:00Z',
    awaitingReply: true,
    followUpOn: '2020-11-30',
    parties: [{ type: 'person', id: at.person.split('/').pop(), role: 'to' }],
  })
  const thread = page
    .getByRole('main')
    .getByRole('region', { name: 'Threads' })
    .locator('[data-thread]')
    .filter({ hasText: wide.subject })
  const seen = (text: string | RegExp) => thread.getByText(text).filter({ visible: true })
  await open(page, '/communication', 1280)
  await expect(seen(SHORT.person.join(' '))).toBeVisible()
  const row = (await thread.boundingBox())!
  const title = (await seen(wide.subject).boundingBox())!
  const day = (await seen(wide.day).boundingBox())!
  const state = (await seen(wide.state).boundingBox())!
  expect(state.y).toBeGreaterThan(title.y + 12)
  expect(Math.abs(state.y + state.height / 2 - day.y - day.height / 2)).toBeLessThan(3)
  expect(day.x + day.width).toBeLessThan(state.x)
  const end = row.x + row.width - state.x - state.width
  expect(end).toBeGreaterThanOrEqual(12)
  expect(end).toBeLessThan(24)
  const cut = await seen(SHORT.person.join(' ')).evaluate((e) => e.scrollWidth - e.clientWidth)
  expect(cut).toBe(0)
})
