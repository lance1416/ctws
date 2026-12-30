import { expect, test } from '@playwright/test'
import { apiPost, registerFreshUser, WEB } from './helpers'

test('a held Enter on Delete does not also confirm it', async ({ page }) => {
  await registerFreshUser(page)
  const person = await apiPost(page, '/people', { name: 'Keep me' })
  await page.goto(`/people/${person.id}`)
  const more = page.getByRole('main').getByRole('button', { name: 'More', exact: true })
  await more.click()
  await page.getByRole('menuitem', { name: /^Delete / }).focus()
  // Key repeat: the second Enter lands on whatever took focus when the question opened.
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alertdialog')).toBeVisible()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('alertdialog')).toHaveCount(0)
  await expect(more).toBeFocused()
  const res = await page.request.get('/api/v1/people', { headers: WEB })
  const names = ((await res.json()) as { people: { name: string }[] }).people.map((p) => p.name)
  expect(names).toContain('Keep me')
})
