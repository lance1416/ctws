import { expect, test, type Page } from '@playwright/test'
import { apiPost, registerFreshUser, WEB } from './helpers'

const block = (page: Page) =>
  page.getByRole('main').getByRole('region', { name: 'Mentioned without @' })

const bodyOf = async (page: Page, id: string) =>
  (
    (await (await page.request.get(`/api/v1/notes/${id}`, { headers: WEB })).json()) as {
      body: string
    }
  ).body

for (const viewport of [
  { width: 1440, height: 900 },
  { width: 390, height: 844 },
])
  test(`a name written without an @ is linked where it is, or let be, at ${viewport.width}`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await registerFreshUser(page)
    const lena = await apiPost(page, '/people', { name: 'Lena Fischer' })
    const asked = await apiPost(page, '/notes', {
      title: 'Questions for the onsite',
      body: '- Lunch with Lena Fischer next week, before the panel.',
    })
    await apiPost(page, '/notes', { title: 'Another Lena', body: 'Lena Fischer sang it.' })
    await page.goto(`/people/${lena.id as string}`)
    const rows = block(page).locator('[data-unlinked]')
    await expect(rows).toHaveCount(2)
    await expect(block(page).locator('[data-count]')).toHaveText('2')
    const row = rows.filter({ hasText: 'Questions for the onsite' })
    await expect(row.locator('p')).toHaveText(
      'Lunch with Lena Fischer next week, before the panel.',
    )

    await row.getByRole('button', { name: 'Mention', exact: true }).click()
    await expect(rows).toHaveCount(1)
    expect(await bodyOf(page, asked.id as string)).toContain(
      `[@Lena Fischer](ctws://person/${lena.id as string})`,
    )
    await expect(page.getByText('Mentioned in Questions for the onsite')).toBeVisible()
    await page.getByRole('button', { name: 'Undo', exact: true }).click()
    await expect(rows).toHaveCount(2)
    expect(await bodyOf(page, asked.id as string)).toBe(
      '- Lunch with Lena Fischer next week, before the panel.',
    )

    await rows
      .filter({ hasText: 'Another Lena' })
      .getByRole('button', { name: 'Not this one' })
      .click()
    await expect(rows).toHaveCount(1)
    await page.reload()
    await expect(rows).toHaveCount(1)
    await expect(rows).toContainText('Questions for the onsite')
  })

test('a project named in many places shows twenty, then the rest; one named nowhere, no block', async ({
  page,
}) => {
  await registerFreshUser(page)
  const atlas = await apiPost(page, '/projects', { name: 'Atlas' })
  const other = await apiPost(page, '/projects', { name: 'Garden' })
  const lines = Array.from({ length: 24 }, (_, i) => `Atlas, page ${i + 1}.`).join('\n\n')
  await apiPost(page, '/notes', { title: 'Holiday', body: lines })
  await page.goto(`/projects/${atlas.id as string}`)
  const rows = block(page).locator('[data-unlinked]')
  await expect(rows).toHaveCount(20)
  await block(page).getByRole('button', { name: '4 more' }).click()
  await expect(rows).toHaveCount(24)
  await expect(rows.first()).toContainText('Atlas, page 1.')

  await page.goto(`/projects/${other.id as string}`)
  await expect(page.getByRole('heading', { name: 'Garden', level: 1 })).toBeVisible()
  await expect(page.getByRole('main').locator('[aria-busy]')).toHaveCount(0)
  await expect(block(page)).toHaveCount(0)
})
