import { expect, test, type Page } from '@playwright/test'
import {
  apiPost,
  makeProject,
  makeReading,
  registerFreshUser,
  sidewaysScroll,
  WEB,
} from './helpers'
import { PHONE, undersized } from './targets'

/**
 * Meetings, Reading and Notes open with everything in them, as every area does: the total beside
 * the title, a search and filters that say what they leave, and the whole list under its heads.
 */
const main = (page: Page) => page.getByRole('main')
const region = (page: Page, name: string) => main(page).getByRole('region', { name, exact: true })
/** One part of a list: a group of the table's rows, or on a phone a region of its own. */
const part = (page: Page, name: string) =>
  main(page).getByRole('rowgroup', { name, exact: true }).or(region(page, name))
const total = (page: Page) => main(page).locator('[data-total]:visible')
const status = (page: Page) => main(page).getByRole('status')
const at = (page: Page) => new URL(page.url()).search
/** Opens a filter and picks one of its choices. */
async function pick(page: Page, filter: string, choice: RegExp) {
  await main(page).getByRole('button', { name: filter, exact: true }).click()
  await page.getByRole('option', { name: choice }).click()
}

const WIDTHS = [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, PHONE]

for (const viewport of WIDTHS) {
  test(`Meetings opens with every meeting, at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await registerFreshUser(page)
    const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
    const projectId = await makeProject(page, 'Job hunt')
    const meet = (title: string, startsLocal: string, more = {}) =>
      apiPost(page, '/meetings', {
        title,
        startsLocal,
        timeZone: 'UTC',
        durationMinutes: 30,
        ...more,
      })
    await meet('Far ahead', '2098-03-14T10:00', { projectId })
    await meet('Further ahead', '2099-03-14T10:00')
    const place = 'The long room on the second floor of the old customs house by the harbour'
    await meet('Long ago', '2019-03-14T10:00', {
      attendeeIds: [lena.id],
      durationMinutes: 90,
      location: place,
    })
    // Three days in one spring: over, so one row, at the last of them.
    await meet('Course', '2020-05-04T10:00', { rrule: 'FREQ=DAILY;UNTIL=20200506T235959Z' })
    await page.goto('/meetings')
    const rows = main(page).locator('[data-meeting]')
    await expect(total(page)).toHaveText('4')
    await expect(region(page, 'Coming').locator('[data-meeting]')).toHaveText([
      /Far ahead/,
      /Further/,
    ])
    await expect(region(page, 'Past').locator('[data-meeting]')).toHaveText([/Course/, /Long ago/])
    await expect(rows.filter({ hasText: 'Course' })).toContainText('May 6, 2020')
    await expect(region(page, 'Past').getByRole('heading')).toHaveText(['May 20201', 'March 20191'])
    const longAgo = rows.filter({ hasText: 'Long ago' })
    await expect(longAgo.getByText('1h 30m')).toBeVisible()
    await expect(longAgo.getByText(place).and(page.locator(':visible'))).toHaveCount(1)
    // The place is cut, not the title.
    const title = longAgo.getByRole('link', { name: 'Long ago' })
    expect(await title.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)

    // Held without notes: the course once, however many of its days have none.
    await main(page)
      .getByRole('button', { name: /^No notes yet/ })
      .click()
    await expect(rows).toHaveText([/Course/, /Long ago/])
    await expect(status(page)).toContainText('2 meetings held without notes')
    await expect(rows.first()).toContainText('3 without notes')
    await expect(main(page).getByRole('link', { name: /^Write the notes for Course/ })).toHaveCount(
      1,
    )
    // At the end of its row, after everything else.
    const write = longAgo.getByRole('link', { name: /^Write/ })
    const [row, button] = [(await longAgo.boundingBox())!, (await write.boundingBox())!]
    expect(row.x + row.width - (button.x + button.width)).toBeLessThan(16)
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
    if (viewport === PHONE) expect(await undersized(page)).toEqual([])
    await main(page).getByRole('button', { name: 'Clear filters' }).click()

    await pick(page, 'With', /Lena Fischer/)
    await expect(rows).toHaveText([/Long ago/])
    await expect(status(page)).toContainText('1 of 4 meetings')
    await pick(page, 'Project', /Job hunt/)
    await expect(main(page)).toContainText('No meeting matches these filters.')
    await main(page).getByRole('button', { name: 'Clear filters' }).first().click()
    await expect(rows).toHaveCount(4)
    await main(page).getByRole('searchbox').fill('lena')
    await expect(rows).toHaveText([/Long ago/])
    await main(page).getByRole('searchbox').fill('')
    await expect(rows).toHaveCount(4)
    expect(at(page)).toBe('')
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
    if (viewport === PHONE) expect(await undersized(page)).toEqual([])
    await rows.filter({ hasText: 'Course' }).getByRole('link').first().click()
    await expect(page).toHaveURL(/at=2020-05-06T10(%3A|:)00$/)
  })

  test(`Reading opens with every item by its state, at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await registerFreshUser(page)
    const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
    const projectId = await makeProject(page, 'Job hunt')
    const book = (title: string, more = {}) => makeReading(page, { kind: 'book', title }, more)
    await book('Zen', { planOn: '2020-03-01' })
    await book('Atlas')
    await book('Being read', { status: 'reading', recommendedById: lena.id, projectId })
    await book('Read', { status: 'done', planOn: '2020-03-01' })
    const dropped = await book('Given up', { status: 'dropped' })
    await makeReading(page, { kind: 'link', url: 'https://linear.invalid/now' })
    await page.goto('/reading')
    const rows = main(page).locator('[data-reading]')
    await expect(total(page)).toHaveText('6')
    await expect(part(page, 'To read').locator('[data-reading]')).toHaveText([
      /now/,
      /Atlas/,
      /Zen/,
    ])
    await expect(region(page, 'Reading').first().getByRole('heading')).toHaveText([
      'Reading1',
      'To read3',
      'Finished1',
      'Dropped1',
    ])
    const by = (title: string) =>
      rows
        .filter({ hasText: title })
        .getByText(viewport === PHONE ? 'Finish by Mar 1, 2020' : 'Mar 1, 2020')
    // Late while it is still to read, and not once it is read.
    const tone = (title: string) => by(title).evaluate((el) => getComputedStyle(el).color)
    expect(await tone('Zen')).not.toBe(await tone('Read'))
    if (viewport.width === 1440)
      await expect(
        page
          .getByRole('navigation', { name: 'Reading' })
          .getByRole('link', { name: 'now', exact: true }),
      ).toBeVisible()
    if (viewport.width === 1440) {
      const row = rows.filter({ hasText: 'Being read' })
      await expect(row.getByRole('link', { name: 'Lena Fischer' })).toHaveAttribute(
        'href',
        `/people/${lena.id}`,
      )
      await expect(row.getByRole('link', { name: 'Job hunt' })).toHaveAttribute(
        'href',
        `/projects/${projectId}`,
      )
    }
    await main(page).getByRole('button', { name: 'Sort Added' }).click()
    await page.getByRole('menuitemradio', { name: 'Title' }).click()
    await expect(part(page, 'To read').locator('[data-reading]')).toHaveText([
      /Atlas/,
      /now/,
      /Zen/,
    ])
    await pick(page, 'Book or link', /Link\s*1/)
    await expect(rows).toHaveText([/now/])
    await expect(status(page)).toContainText('1 of 6 items')
    await main(page).getByRole('button', { name: 'Remove the Book or link filter' }).click()
    await pick(page, 'State', /Dropped\s*1/)
    await expect(rows).toHaveText([/Given up/])
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
    if (viewport === PHONE) expect(await undersized(page)).toEqual([])
    await rows.getByRole('link').first().click()
    await expect(page).toHaveURL(new RegExp(`/reading/${dropped}$`))
    await page.goBack()
    await expect(rows).toHaveText([/Given up/])
  })

  test(`Notes opens with every note, last edited first, at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await registerFreshUser(page)
    const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
    const prep = await apiPost(page, '/notes/folders', { name: 'Prep' })
    const note = (title: string, more = {}) =>
      apiPost(page, '/notes', { title, body: 'words', ...more })
    await note('Bands', { folderId: prep.id })
    const pin = await note('Alone')
    await note('Tiles', { anchor: { type: 'person', id: lena.id } })
    await page.request.patch(`/api/v1/notes/${pin.id}`, { headers: WEB, data: { pinned: true } })
    await page.goto('/notes')
    const rows = main(page).locator('[data-note]')
    await expect(total(page)).toHaveText('3')
    await expect(rows).toHaveCount(3)
    await expect(rows.last()).toContainText('Bands')
    await expect(rows.filter({ hasText: 'Bands' })).toContainText('Prep')
    if (viewport !== PHONE)
      await expect(rows.getByRole('link', { name: 'Lena Fischer' })).toHaveAttribute(
        'href',
        `/people/${lena.id}`,
      )
    await main(page).getByRole('button', { name: 'Sort Last edited' }).click()
    await page.getByRole('menuitemradio', { name: 'Title' }).click()
    await expect(rows).toHaveText([/Alone/, /Bands/, /Tiles/])
    const chip = (name: RegExp) => main(page).getByRole('button', { name })
    await expect(chip(/^Pinned/)).toHaveText('Pinned1')
    await chip(/^Pinned/).click()
    await expect(rows).toHaveText([/Alone/])
    await chip(/^Pinned/).click()
    await chip(/^On another thing/).click()
    await expect(rows).toHaveText([/Tiles/])
    await expect(status(page)).toContainText('1 of 3 notes')
    await main(page).getByRole('button', { name: 'Clear filters' }).click()
    await pick(page, 'Folder', /Prep\s*1/)
    await expect(rows).toHaveText([/Bands/])
    expect(at(page)).toContain(`folder=${prep.id}`)
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
    if (viewport === PHONE) expect(await undersized(page)).toEqual([])
  })
}

test('the meetings sidebar has them all, however far off, and finds one', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  for (let i = 0; i < 9; i++)
    await apiPost(page, '/meetings', {
      title: `Visit ${i}`,
      startsLocal: `201${i}-03-14T10:00`,
      timeZone: 'UTC',
      durationMinutes: 30,
    })
  await page.goto('/meetings')
  const side = page.getByRole('navigation', { name: 'Meetings' })
  await expect(side.locator('[data-meeting-row]')).toHaveCount(9)
  await expect(page.locator('[data-sidebar-count]')).toHaveText('9')
  // The page has the search; the sidebar's own is there once a meeting is open.
  const box = page.getByRole('searchbox', { name: 'Filter meetings' })
  await expect(page.getByRole('searchbox')).toHaveCount(1)
  await side.getByText('Visit 5').click()
  await box.fill('visit 3')
  await expect(side.locator('[data-meeting-row]')).toHaveText([/Visit 3/])
  // Back on the list no word that is not shown narrows the sidebar, nor when one is opened again.
  await page
    .getByRole('navigation', { name: 'Location' })
    .getByRole('link', { name: 'Meetings' })
    .click()
  await expect(page).toHaveURL(/\/meetings$/)
  await expect(box).toHaveCount(0)
  await expect(side.locator('[data-meeting-row]')).toHaveCount(9)
  await side.getByText('Visit 5').click()
  await expect(box).toHaveValue('')
})

test('no area’s sidebar has a search beside the one on its list', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await registerFreshUser(page)
  for (let i = 0; i < 9; i++) {
    await apiPost(page, '/projects', { name: `Project ${i}` })
    await apiPost(page, '/people', { givenName: `Person${i}` })
    await apiPost(page, '/notes', { title: `Note ${i}`, body: 'x' })
    await apiPost(page, '/reading', { kind: 'book', title: `Book ${i}` })
  }
  for (const area of ['projects', 'people', 'reading', 'notes']) {
    await page.goto(`/${area}`)
    await expect(page.getByRole('main').getByRole('searchbox')).toHaveCount(1)
    await expect(page.getByRole('searchbox', { name: /^Filter/ })).toHaveCount(0)
  }
  // The Tasks page lists tasks and its sidebar projects: both can be searched.
  await page.goto('/tasks')
  await page.getByRole('searchbox', { name: 'Filter projects' }).fill('project 3')
  await expect(
    page.getByRole('navigation', { name: 'Tasks' }).getByRole('link', { name: /^Project/ }),
  ).toHaveCount(1)
  await page.goto('/projects/new')
  await expect(page.getByRole('searchbox', { name: 'Filter projects' })).toBeVisible()
})
