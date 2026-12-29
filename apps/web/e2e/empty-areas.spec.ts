import { expect, test } from '@playwright/test'
import { makeProject, registerFreshUser } from './helpers'

const AREAS = [
  ['/people', 'No people yet', 'anyone you want to remember things about', 'New person'],
  ['/organisations', 'No organisations yet', 'any place you deal with', 'New organisation'],
  ['/meetings', 'No meetings yet', 'with notes for each', 'New meeting'],
  ['/communication', 'No communication yet', 'you want to keep track of', 'Log a message'],
  ['/reading', 'No reading yet', 'Books and pages', 'Add reading'],
  ['/notes', 'No notes yet', 'Text of your own', 'New note'],
  ['/projects', 'No projects yet', 'Work with an end', 'New project'],
] as const

for (const width of [1440, 390])
  test(`an area with nothing says what goes in it, over its one button, at ${width}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width, height: 900 })
    await registerFreshUser(page)
    const main = page.getByRole('main')
    for (const [at, name, says, button] of AREAS) {
      await page.goto(at)
      await expect(main.getByRole('heading', { name, exact: true }), at).toBeVisible()
      await expect(main, at).toContainText(says)
      const role = at === '/projects' ? 'link' : 'button'
      await expect(main.getByRole(role, { name: new RegExp(`^${button}`) }), at).toBeVisible()
      await expect(main.getByRole('searchbox'), at).toHaveCount(0)
      await expect(main.getByRole('columnheader'), at).toHaveCount(0)
    }
  })

test('with no projects the inbox is there still; one project brings the list back', async ({
  page,
}) => {
  await registerFreshUser(page)
  await page.goto('/projects')
  const main = page.getByRole('main')
  await expect(main.getByRole('heading', { name: 'No projects yet' })).toBeVisible()
  await main.getByRole('link', { name: 'Inbox' }).click()
  await expect(page.getByRole('heading', { name: 'Inbox', level: 1 })).toBeVisible()
  await makeProject(page, 'Job hunt')
  await page.goto('/projects')
  await expect(main.getByRole('link', { name: 'Job hunt' })).toBeVisible()
  await expect(main.getByRole('searchbox', { name: 'Find a project' })).toBeVisible()
})
