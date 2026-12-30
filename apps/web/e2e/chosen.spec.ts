import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, registerFreshUser, textContrast } from './helpers'

/** The chosen one of a row of tabs or options has a line at its foot; the others have none. */
test.use({ viewport: { width: 1440, height: 900 } })

/** Each option's line: how thick, and whether it is in the option's own ink. */
const lines = (options: Locator) =>
  options.evaluateAll((all) =>
    all.map((el) => {
      const s = getComputedStyle(el)
      const chosen =
        el.getAttribute('aria-selected') === 'true' ||
        el.getAttribute('aria-checked') === 'true' ||
        el.getAttribute('aria-pressed') === 'true' ||
        el.getAttribute('aria-current') !== null
      if (s.backgroundImage === 'none') return { chosen, line: null }
      return {
        chosen,
        line: s.backgroundSize.split(' ').at(-1),
        inInk: s.backgroundImage.includes(s.color),
      }
    }),
  )

async function onlyTheChosen(options: Locator) {
  // The types come with the list: until then there is All alone.
  await expect(options.nth(1)).toBeVisible()
  const all = await lines(options)
  expect(all.filter((o) => o.chosen)).toEqual([{ chosen: true, line: '2px', inInk: true }])
  // The line is in the words' ink, so it is as clear on the ground as they are.
  const at = all.findIndex((o) => o.chosen)
  expect(await textContrast(options.nth(at))).toBeGreaterThanOrEqual(3)
  for (const o of all.filter((x) => !x.chosen)) expect(o.line).toBeNull()
}

for (const colorScheme of ['light', 'dark'] as const) {
  test.describe(colorScheme, () => {
    test.use({ colorScheme })

    test('a line marks the chosen switch, timeline tab, search kind and organisation type', async ({
      page,
    }) => {
      await registerFreshUser(page)
      const org = await apiPost(page, '/organisations', {
        name: 'Harbour Lettings',
        type: 'agency',
      })
      await apiPost(page, '/people', { name: 'Harbour Lee' })

      await page.goto('/settings/preferences')
      for (const row of await switches(page)) await onlyTheChosen(row)

      await page.goto(`/organisations/${org.id}`)
      await onlyTheChosen(
        page
          .getByRole('region', { name: 'Timeline' })
          .getByRole('tablist', { name: 'Show' })
          .getByRole('tab'),
      )

      await page.goto('/organisations')
      await onlyTheChosen(
        page
          .getByRole('navigation', { name: 'Organisations' })
          .getByRole('group', { name: 'Type' })
          .getByRole('link'),
      )

      await page.keyboard.press('ControlOrMeta+k')
      await page.getByRole('combobox', { name: 'Search' }).fill('Harbour')
      const kinds = page.getByRole('tablist', { name: 'Kinds' })
      await onlyTheChosen(kinds.getByRole('tab'))
      await page.keyboard.press('Tab')
      const chosen = kinds.getByRole('tab', { selected: true })
      await expect(chosen).not.toHaveAccessibleName(/^All/)
      await onlyTheChosen(kinds.getByRole('tab'))
      // The kinds say which list they are of.
      const list = await chosen.getAttribute('aria-controls')
      await expect(page.getByRole('listbox', { name: /^Results/ })).toHaveAttribute('id', list!)
    })
  })
}

async function switches(page: Page): Promise<Locator[]> {
  const groups = page.locator('main [role=radiogroup], main [role=tablist]')
  await expect(groups.first()).toBeVisible()
  const rows = await groups.all()
  return rows.map((g) => g.locator('[role=radio], [role=tab]'))
}
