import { expect, type Locator, type Page } from '@playwright/test'

/** The month a button opens to pick a day. */
export const month = (page: Page) =>
  page.getByRole('dialog').filter({ has: page.locator('[data-cell]') })
export const cell = (page: Page, day: string) => page.locator(`[data-cell="${day}"]`)

/** Every day of it is in the window and takes its own press. */
export async function whole(page: Page) {
  await expect(page.locator('[data-cell]').first()).toBeVisible()
  await expect
    .poll(() =>
      page.locator('[data-cell]').evaluateAll((all) =>
        all
          .filter((c) => {
            const r = c.getBoundingClientRect()
            const top = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
            return !top || !c.contains(top)
          })
          .map((c) => c.getAttribute('data-cell')),
      ),
    )
    .toEqual([])
}

/** The mouse's own press in the middle of it. */
export async function press(page: Page, target: Locator) {
  const box = (await target.boundingBox())!
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2)
}

/** The month that holds `day`, from the one it opened on. */
export async function turnTo(page: Page, day: string) {
  if ((await cell(page, day).count()) === 0)
    await page.getByRole('button', { name: 'Next month' }).click()
  await whole(page)
}
