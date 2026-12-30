import { expect, test, type Page } from '@playwright/test'
import {
  apiPost,
  editCircles,
  makeProject,
  makeTask,
  openTree,
  registerFreshUser,
  WEB,
} from './helpers'

/** Every list that is put in order by a drag, put in order by a press or a key instead. */

const item = (page: Page, name: string | RegExp) => page.getByRole('menuitem', { name })
const live = (page: Page, words: string) =>
  page.locator('[aria-live="polite"]').filter({ hasText: words })

for (const [on, viewport] of [
  ['a desk', { width: 1440, height: 900 }],
  ['a phone', { width: 390, height: 844 }],
] as const)
  test(`on ${on}, a resource moves up and down from its menu`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await registerFreshUser(page)
    const org = await apiPost(page, '/organisations', { name: 'Stripe' })
    for (const name of ['Careers', 'Contract', 'Pricing'])
      await apiPost(page, '/resources', {
        owner: { type: 'organisation', id: org.id },
        url: `https://stripe.com/${name.toLowerCase()}`,
        name,
      })
    await page.goto(`/organisations/${org.id}`)
    const block = page.getByRole('region', { name: 'Resources', exact: true })
    const open = async (name: string) => {
      await block.locator('[data-resource]').filter({ hasText: name }).hover()
      await block.getByRole('button', { name: `More for ${name}` }).click()
    }
    await open('Careers')
    await expect(item(page, /^Move up/)).toHaveAttribute('aria-disabled', 'true')
    await item(page, /^Move down/).click()
    await expect(block.locator('[data-resource-link]')).toHaveText([
      /^Contract/,
      /^Careers/,
      /^Pricing/,
    ])
    await open('Pricing')
    await expect(item(page, /^Move down/)).toHaveAttribute('aria-disabled', 'true')
    await item(page, /^Move up/).click()
    await expect(block.locator('[data-resource-link]')).toHaveText([
      /^Contract/,
      /^Pricing/,
      /^Careers/,
    ])
  })

test('a circle moves from its grip’s menu or by Alt and an arrow, as the grip says', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.request.put('/api/v1/people/circles', {
    headers: WEB,
    data: { circles: [{ name: 'Family' }, { name: 'Climbing' }, { name: 'Work' }] },
  })
  await apiPost(page, '/people', { name: 'Ann Lee' })
  await page.goto('/people')
  await editCircles(page)
  const rows = page.locator('[data-circle-row]')
  const grip = page.getByRole('button', { name: 'Move Family' })
  await expect(grip).toHaveAccessibleDescription(
    'Alt and the up or down arrow move it. Space opens a menu that moves it too.',
  )
  await grip.focus()
  await page.keyboard.press('Space')
  await expect(item(page, /^Move up/)).toHaveAttribute('aria-disabled', 'true')
  await item(page, /^Move down/).click()
  await expect(rows).toContainText(['Climbing', 'Family', 'Work'])
  await expect(live(page, 'moved to')).toHaveText('Family, moved to 2 of 3.')
  await expect(grip).toBeFocused()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(rows).toContainText(['Climbing', 'Work', 'Family'])
  await expect(live(page, 'moved to')).toHaveText('Family, moved to 3 of 3.')
})

test('a stage moves from its grip’s menu or by Alt and an arrow, as the grip says', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Job hunt')
  const put = await page.request.put(`/api/v1/projects/${pid}/stages`, {
    headers: WEB,
    data: { stages: ['Applied', 'Onsite', 'Offer'].map((name) => ({ name })) },
  })
  const { stages } = (await put.json()) as { stages: { id: string }[] }
  await makeTask(page, pid, 'Stripe', { stageId: stages[0]!.id })
  await page.goto(`/projects/${pid}?view=board`)
  await page.getByRole('tab', { name: 'Stage' }).click()
  await page.getByRole('button', { name: 'Edit stages' }).click()
  const rows = page.locator('[data-stage-row]')
  const grip = page.getByRole('button', { name: 'Move Applied' })
  await expect(grip).toHaveAccessibleDescription(
    'Alt and the up or down arrow move it. Space opens a menu that moves it too.',
  )
  await grip.click()
  await item(page, /^Move down/).click()
  await expect(rows).toContainText(['Onsite', 'Applied', 'Offer'])
  await expect(live(page, 'moved to')).toHaveText('Applied, moved to 2 of 3.')
  await grip.focus()
  await page.keyboard.press('Alt+ArrowDown')
  await expect(rows).toContainText(['Onsite', 'Offer', 'Applied'])
})

test('a task moves and is selected from its grip’s menu; V selects from the keyboard', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Moving flat')
  for (const title of ['Book the van', 'Pack the books', 'Return the keys'])
    await makeTask(page, pid, title)
  await openTree(page, pid)
  const grip = (title: string) => page.getByRole('button', { name: `Task: ${title}`, exact: true })
  const order = async () =>
    await page
      .locator('[data-handle-id]')
      .evaluateAll((all) => all.map((el) => el.getAttribute('aria-label')!.replace('Task: ', '')))
  await grip('Book the van').click()
  await expect(item(page, /^Move up/)).toHaveAttribute('aria-disabled', 'true')
  await expect(item(page, /^Outdent/)).toHaveAttribute('aria-disabled', 'true')
  await item(page, /^Move down/).click()
  await expect.poll(order).toEqual(['Pack the books', 'Book the van', 'Return the keys'])
  await grip('Book the van').click()
  await item(page, /^Indent/).click()
  const row = page.getByRole('listitem').filter({ has: grip('Book the van') })
  await expect(row).toHaveAttribute('aria-level', '2')
  // A press in the menu is not one on the row under it, which would open the task.
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}$`))
  await expect(page.getByRole('dialog', { name: 'Task details' })).toHaveCount(0)

  await grip('Return the keys').click()
  await item(page, /^Select/).click()
  await expect(page.getByText('1 selected')).toBeVisible()
  await grip('Pack the books').focus()
  await page.keyboard.press('v')
  await expect(page.getByText('2 selected')).toBeVisible()
  await page.keyboard.press('v')
  await expect(page.getByText('1 selected')).toBeVisible()
})
