import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, gate, openValue, registerFreshUser } from './helpers'
import { PHONE } from './targets'

/**
 * A list that offers only some of what fits says how many it left out, and how to reach them. The
 * line is no choice: neither a press nor a key picks it.
 */
const last = (within: Page | Locator) => within.locator('[data-more-offers]')
const LETTERS = 'ABCDEFGHIJKL'

/** Twelve people of one first name: eight offered where people are, four where `@` is. */
async function ninas(page: Page) {
  await registerFreshUser(page)
  for (const letter of LETTERS) await apiPost(page, '/people', { name: `Nina ${letter}stone` })
}

for (const viewport of [{ width: 1440, height: 900 }, { width: 1024, height: 768 }, PHONE]) {
  test(`who a message is with, and whose an address is, at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await ninas(page)
    await page.goto('/communication')
    await page
      .getByRole('main')
      .getByRole('button', { name: /^Log a message/ })
      .first()
      .click()
    const form = page.getByRole('dialog', { name: 'Log a message' })
    const to = form.getByRole('combobox', { name: 'To' })
    await to.fill('Nina')
    // Eight there are, and the row that makes a new one.
    await expect(page.getByRole('option')).toHaveCount(9)
    await expect(page.getByRole('option').last()).toHaveText('New person “Nina”')
    await expect(last(page)).toHaveText('4 more. Type more letters.')
    await last(page).click()
    await expect(to).toBeFocused()
    await expect(form.getByRole('button', { name: /^Remove Nina/ })).toHaveCount(0)
    await to.fill('Nina L')
    await expect(page.getByRole('option')).toHaveText([/Nina Lstone/, 'New person “Nina L”'])
    await expect(last(page)).toHaveCount(0)

    await to.fill('nobody@harbour.example')
    await page.getByRole('option', { name: /Use as an address/ }).click()
    await form
      .locator('button[aria-haspopup="menu"]')
      .filter({ hasText: 'nobody@harbour.example' })
      .click()
    await page.getByRole('menuitem', { name: 'Add to a person' }).click()
    const dialog = page.getByRole('dialog', { name: 'Add to a person' })
    await dialog.getByRole('textbox', { name: 'Find a person' }).fill('Nina')
    await expect(dialog.getByRole('button', { name: /Nina/ })).toHaveCount(8)
    await expect(last(dialog)).toHaveText('4 more. Type more letters.')
  })

  test(`what @ names in a note, at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await ninas(page)
    const note = await apiPost(page, '/notes', { title: 'Plan', body: 'Call' })
    await page.goto(`/notes/${note.id}`)
    const editor = page.locator('[data-markdown-editor] .cm-content')
    await editor.click()
    await editor.press('End')
    await editor.pressSequentially(' @Nina')
    const list = page.locator('.cm-tooltip-autocomplete')
    await expect(list.getByRole('option')).toHaveCount(4)
    await expect(last(list)).toHaveText('8 more. Type more letters.')
    await last(list).click()
    await expect(editor).toContainText('Call @Nina')
    // The editor gives a list just opened no key for its first moment.
    await page.waitForTimeout(200)
    await page.keyboard.press('ArrowUp')
    await expect(list.getByRole('option').last()).toHaveAttribute('aria-selected', 'true')
  })

  test(`what @ names in a text box, at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await ninas(page)
    const at = '2026-09-11T10:30'
    const made = await apiPost(page, '/meetings', {
      title: 'Weekly sync',
      startsLocal: at,
      timeZone: 'UTC',
      durationMinutes: 30,
    })
    // The text box stands in where the editor could not be had.
    await page.route(/MarkdownEditor/, (r) => r.abort())
    await page.goto(`/meetings/${made.meetingId}?at=${at}`)
    const box = page.getByRole('region', { name: 'Notes', exact: true }).locator('textarea')
    await box.pressSequentially('@Nina')
    const list = page.getByRole('listbox', { name: 'Mention' })
    await expect(list.getByRole('option')).toHaveCount(4)
    await expect(last(list)).toHaveText('8 more. Type more letters.')
    await last(list).click()
    await expect(box).toHaveValue('@Nina')
    await box.press('ArrowUp')
    await expect(list.getByRole('option').last()).toHaveAttribute('aria-selected', 'true')
  })

  test(`@ goes on as the editor could not be had, at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await ninas(page)
    const at = '2026-09-11T10:30'
    const made = await apiPost(page, '/meetings', {
      title: 'Weekly sync',
      startsLocal: at,
      timeZone: 'UTC',
      durationMinutes: 30,
    })
    const editor = gate()
    await page.route(/MarkdownEditor/, async (r) => {
      await editor.wait
      await r.abort()
    })
    await page.goto(`/meetings/${made.meetingId}?at=${at}`)
    const box = page.getByRole('region', { name: 'Notes', exact: true }).locator('textarea')
    await box.pressSequentially('@Ni')
    // The box is drawn anew once the editor has failed.
    await box.evaluate((el) => el.setAttribute('data-first', ''))
    editor.open()
    await expect(box).not.toHaveAttribute('data-first')
    await expect(box).toBeFocused()
    await page.keyboard.type('na')
    await expect(box).toHaveValue('@Nina')
    const list = page.getByRole('listbox', { name: 'Mention' })
    await expect(list.getByRole('option')).toHaveCount(4)
  })

  test(`a time zone and another thread, at ${viewport.width}`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await registerFreshUser(page)
    const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
    const zones = await page.evaluate(
      () =>
        Intl.supportedValuesOf('timeZone').filter((z) => z.toLowerCase().includes('america'))
          .length,
    )
    await page.goto(`/people/${lena.id}`)
    await openValue(page, 'Time zone')
    await page.getByRole('combobox', { name: 'Time zone' }).fill('america')
    await expect(page.getByRole('option')).toHaveCount(12)
    await expect(last(page)).toHaveText(`${zones - 12} more. Type more letters.`)

    const said = (subject: string, day: number) =>
      apiPost(page, '/communication', {
        direction: 'received',
        channel: 'email',
        subject,
        occurredAt: `2026-03-${String(day).padStart(2, '0')}T10:00:00Z`,
        parties: [{ type: 'person', id: lena.id, role: 'from' }],
      })
    for (let day = 1; day <= 25; day += 1) await said(`Offer ${day}`, day)
    const loose = await said('Loose', 28)
    await page.goto(`/communication/threads/${loose.threadId}`)
    await page.getByRole('button', { name: 'More for Loose' }).click()
    await page.getByRole('menuitem', { name: /Add to another thread/ }).click()
    const picker = page.getByRole('dialog', { name: 'Add to another thread' })
    await expect(picker.getByRole('option')).toHaveCount(20)
    await expect(last(picker)).toHaveText('5 more. Type more letters.')
    const find = picker.getByRole('combobox', { name: 'Find a thread' })
    await find.fill('Offer')
    await expect(last(picker)).toHaveText('5 more. Type more letters.')
    await find.fill('Offer 25')
    await expect(picker.getByRole('option')).toHaveText([/Offer 25/])
    await expect(last(picker)).toHaveCount(0)
  })
}
