import { expect, test, type Locator, type Page } from '@playwright/test'
import { makeProject, makeTask, openRow, registerFreshUser, taskNotes } from './helpers'

/**
 * A key pressed while an input method is still composing is its own. Chrome and Firefox say so on
 * the key; Safari, whose composition has ended by then, only by its code.
 */
const BY_BROWSER = [
  { isComposing: true, keyCode: 229 },
  { isComposing: false, keyCode: 229 },
]

async function pressComposing(box: Locator, key: string) {
  for (const how of BY_BROWSER)
    await box.evaluate(
      (el, init) =>
        el.dispatchEvent(
          new KeyboardEvent('keydown', { ...init, bubbles: true, cancelable: true }),
        ),
      { ...how, key },
    )
}

const PLACES: Record<string, (page: Page) => Promise<Locator>> = {
  Capture: async (page) => {
    await page.goto('/today')
    await page.getByRole('button', { name: /^Capture/ }).click()
    return page
      .getByRole('textbox', { name: /thought/i })
      .or(page.getByPlaceholder(/Capture a task/))
      .first()
  },
  search: async (page) => {
    await page.goto('/today')
    await page.getByRole('button', { name: /^Search everything/ }).click()
    return page.getByRole('dialog').getByRole('combobox')
  },
  'a new meeting': async (page) => {
    await page.goto('/meetings')
    await page
      .getByRole('button', { name: /^New meeting/ })
      .first()
      .click()
    return page.getByRole('dialog').getByRole('textbox').first()
  },
  'a message, its subject': async (page) => {
    await page.goto('/communication')
    await page.getByRole('main').getByRole('button', { name: /^Log/ }).first().click()
    return page.getByRole('form', { name: 'Log a message' }).getByLabel('Subject')
  },
  'a message, its text': async (page) => {
    await page.goto('/communication')
    await page.getByRole('main').getByRole('button', { name: /^Log/ }).first().click()
    const text = page.getByRole('form', { name: 'Log a message' }).locator('.cm-content')
    await text.click()
    return text
  },
  'a task’s notes in the side panel': async (page) => {
    const pid = await makeProject(page, 'Job hunt')
    await makeTask(page, pid, 'Lease', { notes: 'x' })
    await page.goto(`/projects/${pid}`)
    await openRow(page, 'Lease')
    const text = await taskNotes(page)
    await text.click()
    return text
  },
}

for (const [where, open] of Object.entries(PLACES))
  test(`Esc and Enter that an input method takes do nothing else, in ${where}`, async ({
    page,
  }) => {
    await registerFreshUser(page)
    const box = await open(page)
    await expect(box).toBeVisible()
    await box.focus()
    await page.keyboard.type('ni')
    const writes: string[] = []
    page.on('request', (r) => {
      if (r.method() === 'POST') writes.push(r.url())
    })
    await pressComposing(box, 'Escape')
    await pressComposing(box, 'Enter')
    // A close is drawn at once, and an answer to a send takes a moment.
    await page.waitForTimeout(300)
    await expect(box).toBeVisible()
    await expect(box).toBeFocused()
    expect(writes).toEqual([])
    await page.keyboard.press('Escape')
    await expect(box.and(page.locator(':focus'))).toHaveCount(0)
  })
