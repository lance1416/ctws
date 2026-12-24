import { expect, test, type Page } from '@playwright/test'
import { accountZone, apiPost, dayInZone, makeProject, registerFreshUser, WEB } from './helpers'

/** Names longer than their place: cut with "…" and whole in the title, or on more lines. */

const NAME = 'Rijksinstituut voor Volksgezondheid en Milieu, Centre for Epidemiology and Cohorts'
const WORD = 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft'

const rolesOf = async (page: Page, id: string, roles: object[]) => {
  const res = await page.request.put(`/api/v1/people/${id}/roles`, {
    headers: WEB,
    data: { roles },
  })
  expect(res.ok(), await res.text()).toBe(true)
}

/** Words drawn past what cuts them, or past the window, that no "…" or title says. */
const spilt = (page: Page) =>
  page.evaluate(() => {
    const out: string[] = []
    const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT)
    while (walk.nextNode()) {
      const text = walk.currentNode as Text
      const own = text.parentElement!
      if (!text.data.trim() || own.getClientRects().length === 0 || own.closest('.sr-only, svg'))
        continue
      if (own.closest('[aria-hidden="true"]')) continue
      const range = document.createRange()
      range.selectNodeContents(text)
      const { right, width } = range.getBoundingClientRect()
      let clip: Element | null = own
      while (clip && getComputedStyle(clip).overflowX === 'visible') clip = clip.parentElement
      const end = clip?.getBoundingClientRect().right ?? innerWidth
      if (width === 0 || right <= Math.min(end, innerWidth) + 1) continue
      const cut = clip && getComputedStyle(clip).textOverflow === 'ellipsis'
      if (!cut || !own.closest('[title]')) out.push(text.data.slice(0, 40))
    }
    const main = document.querySelector('main')!
    if (main.scrollWidth > main.clientWidth) out.push('the page scrolls sideways')
    return [...new Set(out)]
  })

test('a name cut with "…" is whole in its title, wherever it is', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await registerFreshUser(page)
  const project = await makeProject(page, NAME)
  const { id: firm } = await apiPost(page, '/organisations', { name: NAME, city: NAME })
  const { id: person } = await apiPost(page, '/people', {
    givenName: 'Aleksandra Maria Antonia',
    familyName: 'Konstantinopoulou-Whitfield de Vasconcelos e Albuquerque',
    city: 'Llanfairpwllgwyngyllgogerychwyrndrobwllllantysiliogogogoch',
    channels: [
      { kind: 'email', value: `aleksandra.konstantinopoulou@${'cohorts.'.repeat(6)}example` },
    ],
    projectIds: [project],
  })
  await rolesOf(page, person, [{ organisationId: firm, title: 'Head' }])
  const zone = await accountZone(page)
  await apiPost(page, '/meetings', {
    title: 'Planning',
    startsLocal: `${dayInZone(zone)}T10:00`,
    timeZone: zone,
    durationMinutes: 30,
    location: NAME,
    attendeeIds: [person],
  })
  const { id: linked } = await apiPost(page, '/people', { name: 'Tom Okafor' })
  await apiPost(page, '/relations', {
    from: { type: 'project', id: project },
    to: { type: 'person', id: linked },
    note: NAME,
  })
  for (const at of [
    `/projects/${project}`,
    `/organisations/${firm}`,
    `/people/${person}`,
    `/projects/${project}?inspect=person:${person}`,
  ]) {
    await page.goto(at, { waitUntil: 'networkidle' })
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    if (at.includes('inspect'))
      await expect(page.getByLabel('Inspector').getByRole('heading', { level: 2 })).toHaveAttribute(
        'title',
        /^Aleksandra/,
      )
    await expect.poll(() => spilt(page), at).toEqual([])
    await expect(page.getByRole('main').getByTitle(NAME).first()).toBeVisible()
  }
  // To, in Log a message: the person and what is offered.
  await page.goto(`/organisations/${firm}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await page.locator('body').press('n')
  await page.keyboard.press('x')
  const form = page.getByRole('dialog', { name: 'Log a message' })
  await expect(form.getByTitle(NAME)).toBeVisible()
  await expect.poll(() => spilt(page), 'the form').toEqual([])
})

test('one word longer than its place goes on to the next line', async ({ page }) => {
  // 26 pages, one after the other.
  test.slow()
  await page.setViewportSize({ width: 1280, height: 900 })
  await registerFreshUser(page)
  const { id: firm } = await apiPost(page, '/organisations', {
    name: WORD,
    type: WORD.slice(0, 40),
    city: WORD,
    note: WORD,
  })
  const { id: person } = await apiPost(page, '/people', {
    givenName: WORD.slice(0, 60),
    familyName: WORD.slice(0, 60),
    city: WORD,
  })
  await rolesOf(page, person, [
    { organisationId: firm, title: WORD, from: '2019-01', to: '2020-01' },
  ])
  await apiPost(page, '/communication', {
    direction: 'sent',
    channel: 'email',
    subject: WORD,
    body: WORD,
    parties: [{ type: 'person', id: person, role: 'to' }],
  })
  for (const width of [1440, 1280, 390])
    for (const at of [
      `/organisations/${firm}`,
      `/organisations/${firm}?inspect=person:${person}`,
      `/people/${person}`,
      `/people/${person}?inspect=organisation:${firm}`,
    ]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(at, { waitUntil: 'networkidle' })
      await expect(page.getByRole('main').getByText(WORD.slice(0, 60)).first()).toBeAttached()
      await expect.poll(() => spilt(page), `${at} at ${width}`).toEqual([])
    }
  // The pages that change them, and the others whose head is "Edit" and the name.
  const zone = await accountZone(page)
  const { id: item } = await apiPost(page, '/reading', { kind: 'book', title: WORD })
  const { meetingId: meeting } = await apiPost(page, '/meetings', {
    title: WORD,
    startsLocal: `${dayInZone(zone)}T10:00`,
    timeZone: zone,
    durationMinutes: 30,
  })
  for (const width of [1440, 1280, 390])
    for (const at of [
      `/organisations/${firm}/edit`,
      `/people/${person}/edit`,
      `/reading/${item}/edit`,
      `/meetings/${meeting}/edit?at=${dayInZone(zone)}T10:00&scope=one`,
    ]) {
      await page.setViewportSize({ width, height: 900 })
      await page.goto(at, { waitUntil: 'networkidle' })
      await expect(page.locator('[data-form-head]')).toContainText(WORD.slice(0, 60))
      await expect.poll(() => spilt(page), `${at} at ${width}`).toEqual([])
    }
  // What is asked before it is deleted.
  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 844 })
    await page.goto(`/organisations/${firm}/edit`, { waitUntil: 'networkidle' })
    await page.getByRole('button', { name: /^Delete/ }).click()
    await expect(page.getByRole('alertdialog')).toBeVisible()
    await expect.poll(() => spilt(page), `the question at ${width}`).toEqual([])
  }
})

test('Escape in a project’s New gives the focus back to New', async ({ page }) => {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Atlas')
  await page.goto(`/projects/${project}`)
  const make = page.getByRole('main').getByRole('button', { name: /^New( N)?$/ })
  await make.click()
  await expect(page.getByRole('textbox', { name: 'What to make' })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('menu')).toHaveCount(0)
  await expect(make).toBeFocused()
})
