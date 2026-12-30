import { expect, test, type Locator, type Page } from '@playwright/test'
import {
  apiPost,
  headNew,
  makeProject,
  makeTask,
  openCapture,
  openTaskPane,
  openValue,
  registerFreshUser,
} from './helpers'

/**
 * What a box or a button opens lies over the page, whole in the window: the block, the list or the
 * form it is in does not cut it off. Looked at where it is drawn, as a hand would press it.
 */

/** The points of it that something else covers, or that are out of the window: none. */
async function whole(panel: Locator) {
  await expect(panel).toBeVisible()
  await expect
    .poll(() =>
      panel.evaluate((el) => {
        const r = el.getBoundingClientRect()
        const lost: string[] = []
        for (const x of [0.03, 0.5, 0.97])
          for (const y of [0.03, 0.25, 0.5, 0.75, 0.97]) {
            const top = document.elementFromPoint(r.x + r.width * x, r.y + r.height * y)
            if (!top || !el.contains(top)) lost.push(`${x},${y}`)
          }
        return lost
      }),
    )
    .toEqual([])
}
const month = (page: Page) =>
  page
    .locator('.shadow-float')
    .filter({ has: page.locator('[data-cell]') })
    .last()

for (const size of [
  { width: 1440, height: 900 },
  { width: 1100, height: 700 },
  { width: 390, height: 844 },
  { width: 1440, height: 600 },
]) {
  const at = `${size.width} by ${size.height}`

  test(`the lists of zones, cities and people, ${at}`, async ({ page }) => {
    await page.setViewportSize(size)
    await registerFreshUser(page)
    const ada = await apiPost(page, '/people', { name: 'Ada Role' })
    for (let i = 1; i <= 6; i++)
      await apiPost(page, '/people', {
        name: `Lena ${i}`,
        channels: [{ kind: 'email', value: `lena${i}@a.example` }],
      })

    await page.goto('/settings/preferences')
    const zone = page.getByRole('combobox', { name: 'Time zone' })
    await page.getByRole('button', { name: /^Time zone/ }).click()
    await zone.pressSequentially('eu')
    await whole(page.getByRole('listbox'))

    await page.goto(`/people/${ada.id}`)
    await openValue(page, 'Hometown')
    const hometown = page.getByRole('combobox', { name: 'Hometown' })
    await hometown.evaluate((el) => el.scrollIntoView({ block: 'end' }))
    await hometown.pressSequentially('San')
    await whole(page.getByRole('listbox'))

    await page.goto('/communication')
    await page
      .getByRole('main')
      .getByRole('button', { name: /^Log a message/ })
      .first()
      .click()
    const form = page.getByRole('dialog', { name: 'Log a message' })
    await form.getByRole('button', { name: 'Cc', exact: true }).click()
    await form.getByRole('button', { name: 'Bcc', exact: true }).click()
    await form.getByRole('combobox', { name: 'Bcc' }).pressSequentially('len')
    await whole(page.getByRole('listbox', { name: 'Bcc: matches' }))
  })

  test(`the month in Create task and Log a message, a project’s list in Capture, ${at}`, async ({
    page,
  }) => {
    await page.setViewportSize(size)
    await registerFreshUser(page)
    const pid = await makeProject(page, 'Atlas')
    for (let i = 1; i <= 6; i++) await makeProject(page, `Lena ${i}`)
    await page.goto(`/projects/${pid}`)
    await headNew(page).first().click()
    await page.getByRole('menuitem', { name: /^Task\b/ }).click()
    await page.getByRole('button', { name: 'Open the calendar' }).first().click()
    await whole(month(page))

    await page.goto('/communication')
    await page
      .getByRole('main')
      .getByRole('button', { name: /^Log a message/ })
      .first()
      .click()
    await page
      .getByRole('dialog', { name: 'Log a message' })
      .getByRole('button', { name: 'Open the calendar' })
      .first()
      .click()
    await whole(month(page))

    await page.goto('/today')
    await (await openCapture(page)).pressSequentially('Write it up #Len')
    await whole(page.getByRole('listbox'))
  })
}

/** Whether a press in the middle of it, where it is drawn, is its own. */
const pressable = (l: Locator) =>
  l.evaluate((el) => {
    const r = el.getBoundingClientRect()
    return el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2))
  })

test('in a very low window a calendar scrolls, so that its last things can be pressed', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 460 })
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  await makeTask(page, pid, 'Send the contract')
  const reach = async (last: Locator) => {
    const box = (await month(page).boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + 200)
    await page.mouse.wheel(0, 400)
    await expect.poll(() => pressable(last)).toBe(true)
  }
  await openTaskPane(page, pid, 'Send the contract')
  await page.getByRole('button', { name: /^Due/ }).last().click()
  await whole(month(page))
  await reach(page.getByLabel('Due time'))

  await page.goto(`/projects/${pid}`)
  await headNew(page).first().click()
  await page.getByRole('menuitem', { name: /^Task\b/ }).click()
  await page.getByRole('button', { name: 'Open the calendar' }).last().click()
  await whole(month(page))
  await reach(month(page).locator('[data-cell]').last())
})
