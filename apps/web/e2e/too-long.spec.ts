import { expect, test } from '@playwright/test'
import { registerFreshUser } from './helpers'

const LONG = 'x'.repeat(600)

test('a name or a title that is too long is said by its field, with how long it can be', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.goto('/people/new')
  await page
    .getByRole('textbox', { name: /given|first/i })
    .first()
    .fill(LONG)
  await page.getByRole('button', { name: /^Create person/ }).click()
  await expect(page.getByRole('alert')).toContainText(
    'Too long: the given name can have 200 characters at most.',
  )
})
