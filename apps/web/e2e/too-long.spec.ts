import { expect, test } from '@playwright/test'
import { apiPost, registerFreshUser } from './helpers'

const LONG = 'x'.repeat(600)

test('a name or a title that is too long is said by its field, with how long it can be', async ({
  page,
}) => {
  await registerFreshUser(page)
  const { id } = await apiPost<{ id: string }>(page, '/people', { givenName: 'Mira' })

  await page.goto(`/people/${id}/edit`)
  await page
    .getByRole('textbox', { name: /given|first/i })
    .first()
    .fill(LONG)
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect(page.getByRole('alert')).toContainText(
    'Too long: the given name can have 200 characters at most.',
  )
})
