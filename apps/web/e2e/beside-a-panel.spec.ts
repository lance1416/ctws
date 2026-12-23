import { expect, test, type Page } from '@playwright/test'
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

/** A person, their organisation and a project, with something in each of their blocks. */
async function world(page: Page) {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Job hunt')
  const northwind = await apiPost(page, '/organisations', {
    name: 'Northwind Trading Company',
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
    givenName: 'Lena',
    familyName: 'Fischer',
    channels: [{ kind: 'email', value: 'lena.fischer@northwind.example' }],
    circleIds: [circles[0]!.id],
    projectIds: [project],
  })
  const roles = await page.request.put(`/api/v1/people/${lena.id}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: northwind.id, title: 'Engineering manager' }] },
  })
  expect(roles.ok(), await roles.text()).toBe(true)
  for (const [i, subject] of ['Onsite dates and who is in the panel', 'Portfolio review'].entries())
    await apiPost(page, '/communication', {
      direction: i ? 'received' : 'sent',
      channel: 'email',
      subject,
      body: 'Could we move to Wednesday?',
      occurredAt: '2026-10-05T10:00:00Z',
      projectId: project,
      ...(i ? {} : { awaitingReply: true, followUpOn: '2026-10-12' }),
      parties: [{ type: 'person', id: lena.id, role: i ? 'from' : 'to' }],
    })
  return {
    person: `/people/${lena.id}`,
    organisation: `/organisations/${northwind.id}`,
    project: `/projects/${project}`,
  }
}

for (const which of ['person', 'organisation', 'project'] as const)
  test(`the page of a ${which} with Log a message open beside it, 1100 to 1600`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1600, height: 900 })
    const at = await world(page)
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
