import { expect, test, type Locator } from '@playwright/test'
import { apiPost, makeProject, registerFreshUser, WEB } from './helpers'
import { dayOffset } from './days'

/**
 * The delete (or cancel) zone sits below everything else and never above the floor: pushed to the
 * bottom of a surface shorter than the screen, after the last line of a taller one.
 */

/** The zone, where it sits, and everything on the same surface that is not part of it. */
function measure(zone: Locator, surface: string) {
  return zone.evaluate((el, selector) => {
    const box = el.closest(selector) as HTMLElement
    const b = box.getBoundingClientRect()
    const s = getComputedStyle(box)
    const z = el.getBoundingClientRect()
    // The lowest edge of everything on the surface outside the zone and its ancestors.
    // What scrolls inside a box of its own (a long note's editor) shows down to that box's edge.
    const shownBottom = (n: Element) => {
      let bottom = n.getBoundingClientRect().bottom
      for (let up = n.parentElement; up && up !== box; up = up.parentElement)
        if (/auto|scroll|hidden/.test(getComputedStyle(up).overflowY))
          bottom = Math.min(bottom, up.getBoundingClientRect().bottom)
      return bottom
    }
    const above = Array.from(box.querySelectorAll('*'))
      .filter((n) => !el.contains(n) && !n.contains(el))
      .filter((n) => n.getBoundingClientRect().height > 0)
      .reduce((m, n) => Math.max(m, shownBottom(n)), -Infinity)
    const inner = el.firstElementChild as HTMLElement
    return {
      top: z.top,
      bottom: z.bottom,
      // The lowest point the surface can hold content: its bottom less padding and border.
      floor: b.bottom - parseFloat(s.paddingBottom) - parseFloat(s.borderBottomWidth),
      contentBottom: above,
      fills: [getComputedStyle(el).backgroundColor, getComputedStyle(inner).backgroundColor],
      rule: parseFloat(getComputedStyle(inner).borderTopWidth),
    }
  }, surface)
}

const CLEAR = 'rgba(0, 0, 0, 0)'

test('on a meeting’s edit page, Delete this meeting comes after the last field, unfilled', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  const meeting = await apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    title: 'Weekly',
    startsLocal: `${dayOffset(5)}T18:00`,
    timeZone: 'America/Toronto',
    durationMinutes: 60,
  })
  await page.goto(
    `/meetings/${meeting.meetingId}/edit?${new URLSearchParams({ at: meeting.recurrenceId, scope: 'all' })}`,
  )
  const zone = page.locator('main [data-stop-zone]')
  await expect(zone.getByRole('button', { name: 'Delete this meeting' })).toBeVisible()

  const m = await measure(zone, 'main')
  // The main area's floor: the window's, less the status bar under it on a desk.
  const floor = await page.locator('main').evaluate((el) => el.getBoundingClientRect().bottom)
  // On the floor of the main area, inside its own 20px of padding, as a project's edit page has it.
  expect(floor - m.bottom).toBeLessThanOrEqual(21)
  // Last: everything on the page is above it.
  expect(m.contentBottom).toBeLessThanOrEqual(m.top + 0.5)
  // No fill of its own: it belongs to the page, and the rule sets it apart from the form.
  expect(m.fills).toEqual([CLEAR, CLEAR])
  expect(m.rule).toBeGreaterThan(0)
})

test('on a short page, Delete project sits at the bottom of the screen', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Job hunt')
  await page.goto(`/projects/${pid}/edit`)
  const zone = page.locator('main [data-stop-zone]')
  await expect(zone.getByRole('button', { name: /^Delete / })).toBeVisible()

  const m = await measure(zone, 'main')
  // The main area's floor: the window's, less the status bar under it on a desk.
  const floor = await page.locator('main').evaluate((el) => el.getBoundingClientRect().bottom)
  // On the floor of the main area, inside its own 20px of padding.
  expect(floor - m.bottom).toBeLessThanOrEqual(21)
  expect(m.contentBottom).toBeLessThanOrEqual(m.top + 0.5)
  expect(m.fills).toEqual([CLEAR, CLEAR])
  expect(m.rule).toBeGreaterThan(0)
})

test('a held Enter on Delete does not also confirm it', async ({ page }) => {
  await registerFreshUser(page)
  const person = await apiPost(page, '/people', { name: 'Keep me' })
  await page.goto(`/people/${person.id}/edit`)
  const ask = page.getByRole('button', { name: /^Delete / })
  await ask.focus()
  // Key repeat: the second Enter lands on whatever took focus when the question opened.
  await page.keyboard.press('Enter')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(ask).toBeFocused()
  const res = await page.request.get('/api/v1/people', { headers: WEB })
  const names = ((await res.json()) as { people: { name: string }[] }).people.map((p) => p.name)
  expect(names).toContain('Keep me')
})
