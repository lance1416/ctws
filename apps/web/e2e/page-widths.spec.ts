import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, makeProject, registerFreshUser, WEB } from './helpers'

/**
 * What is in a page goes by its own width, not the window's, so nothing is covered, pushed out or
 * left with no room: from the narrowest desk, with the sidebar open, up.
 */

/** The sidebar takes its width from the page at every window width here. */
test.beforeEach(async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem('ctws:sidebar', '1'))
})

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
    // Nothing is past the page's own padding.
    const end = main.getBoundingClientRect().right - parseFloat(getComputedStyle(main).paddingRight)
    for (const box of main.querySelectorAll('section, aside, button'))
      if (!box.closest('[role="dialog"]') && box.getBoundingClientRect().right > end + 1)
        out.push(`"${words(box)}" is past the page`)
    for (const cut of main.querySelectorAll<HTMLElement>('.truncate')) {
      if (cut.closest('[role="dialog"], .sr-only') || !cut.textContent?.trim()) continue
      if (cut.scrollWidth > cut.clientWidth && cut.clientWidth < 40 && cut.offsetParent)
        out.push(`"${words(cut)}" has ${cut.clientWidth}`)
    }
    // A chip is one line high: its words on two are past it.
    for (const t of texts(main)) {
      // Cut after its second line, and whole on hover.
      const clamped = getComputedStyle(t.parentElement!).webkitLineClamp !== 'none'
      if (clamped && t.parentElement!.closest('[title]')) continue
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
    test(`the page of a ${which}${length}, 1024 to 1600`, async ({ page }) => {
      await page.setViewportSize({ width: 1600, height: 900 })
      const at = await world(page, names)
      await page.goto(at[which])
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      for (const width of [1600, 1440, 1360, 1280, 1200, 1100, 1034, 1024]) {
        await page.setViewportSize({ width, height: 900 })
        await expect.poll(() => faults(page), `${which} at ${width}`).toEqual([])
      }
    })

const open = async (page: Page, at: string, width: number) => {
  await page.setViewportSize({ width, height: 900 })
  await page.goto(at)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
}

// The page is the window less 336: the icon bar, the sidebar and its own padding.
test('what a narrow and a wide page look like', async ({ page }) => {
  const at = await world(page, SHORT)
  const main = page.getByRole('main')
  const box = async (l: Locator) => {
    const b = (await l.boundingBox())!
    return { ...b, right: b.x + b.width, bottom: b.y + b.height }
  }
  const list = main.getByRole('region', { name: 'Connections' })
  const details = main.getByRole('region', { name: 'Details' })

  // 698: what they are at the left, everything with them beside it.
  await open(page, at.person, 1034)
  await expect.poll(async () => (await box(details)).right < (await box(list)).x).toBe(true)
  expect((await box(details)).width).toBeCloseTo(280, 0)

  // So they are on Communication, where the state is whole too.
  for (const width of [1440, 1034]) {
    await page.setViewportSize({ width, height: 900 })
    await page.goto('/communication')
    const thread = main.locator('[data-thread]').filter({ hasText: SHORT.subject }).first()
    const day = thread.getByText('Dec 11, 2020').filter({ visible: true })
    expect((await box(day)).height).toBeLessThan(24)
    const chip = thread.getByText(/^Follow up was/).filter({ visible: true })
    expect((await box(chip)).right).toBeLessThanOrEqual((await box(thread)).right - 12)
  }

  // An organisation's actions are at the right of its name.
  await open(page, at.organisation, 1440)
  const log = main.getByRole('button', { name: /^Log a message N/ })
  expect((await box(log)).x).toBeGreaterThanOrEqual(
    (await box(main.getByRole('heading', { level: 1 }))).right,
  )
})

test('a long name is whole in the head of its page', async ({ page }) => {
  const at = await world(page, LONG)
  const main = page.getByRole('main')
  const name = main.getByRole('heading', { level: 1 })
  const whole = {
    person: LONG.person.join(' '),
    organisation: LONG.organisation,
    project: LONG.project,
  }
  // A name is never cut: it takes the lines it needs.
  for (const which of ['person', 'organisation', 'project'] as const) {
    await open(page, at[which], 1600)
    await expect(name).toHaveText(whole[which])
    // The name is a button, a little wider than its words on either side.
    expect(
      await name.getByRole('button').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      which,
    ).toBe(true)
  }
  await page.goto(at.person)
  await expect(main.getByText(LONG.subject).first()).toBeVisible()
  await expect(main.getByTitle(LONG.organisation).first()).toBeVisible()
  await page.goto(at.organisation)
  await expect(main.getByTitle(whole.person).first()).toBeVisible()

  // And in Log a message's To, with room left beside it to type: one line.
  await open(page, at.organisation, 1280)
  await page.locator('body').press('n')
  await page.keyboard.press('x')
  const to = page.getByRole('combobox', { name: 'To' }).locator('..')
  expect((await to.boundingBox())!.height).toBeLessThanOrEqual(36)
})
