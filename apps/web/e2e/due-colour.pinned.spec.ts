import { expect, test } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, WEB } from './helpers'

/**
 * On the server pinned at Thursday, October 22, 2026: a due day has one colour on every page, late
 * red, today and tomorrow amber, later grey.
 */
test.use({ timezoneId: 'Europe/London' })

const COLOURS = {
  light: { late: 'rgb(178, 43, 44)', soon: 'rgb(136, 85, 4)', quiet: 'rgb(87, 92, 104)' },
  dark: { late: 'rgb(255, 167, 167)', soon: 'rgb(255, 211, 69)', quiet: 'rgb(196, 196, 196)' },
}
const TASKS = [
  ['Pay the deposit', '2026-10-20', 'late'],
  ['Send the form', '2026-10-22', 'soon'],
  ['Read the lease', '2026-10-23', 'soon'],
  ['Order the boxes', '2026-10-26', 'quiet'],
] as const

for (const colorScheme of ['light', 'dark'] as const)
  for (const width of [1440, 390])
    test(`a due day has the same colour on every page, ${colorScheme}, ${width} wide`, async ({
      page,
    }) => {
      const colours = COLOURS[colorScheme]
      await page.emulateMedia({ colorScheme })
      await page.setViewportSize({ width, height: 900 })
      await registerFreshUser(page)
      const pid = await makeProject(page, 'Moving flat')
      for (const [title, day] of TASKS)
        await makeTask(page, pid, title, { dueAt: `${day}T17:00:00Z`, scheduledOn: '2026-10-22' })

      const saysAll = async (chips: string, words: readonly string[]) => {
        for (const [i, [title, , tone]] of TASKS.entries()) {
          const chip = page.locator(chips).filter({ hasText: words[i]!, visible: true })
          await expect(chip, `${title} in ${chips}`).toHaveCount(1)
          await expect(chip, `${title} in ${chips}`).toHaveCSS('color', colours[tone])
        }
      }
      await page.goto('/today')
      await saysAll('[data-row-mark]', ['2 days late', 'Due today', 'Tomorrow', 'Mon'])
      await page.goto(`/projects/${pid}`)
      await saysAll('[data-row-due]', ['Oct 20', 'Today', 'Tomorrow', 'Mon'])
      if (width === 390) return
      await page.goto(`/projects/${pid}?view=board`)
      await saysAll('[data-board-due]', ['Oct 20', 'Today', 'Tomorrow', 'Mon'])
      await page.goto('/calendar')
      await saysAll(
        '[data-entry="due"]',
        TASKS.map(([title]) => title),
      )
    })

test('a reading item to finish by a day says it in the same colours', async ({ page }) => {
  const { late, soon, quiet } = COLOURS.light
  await registerFreshUser(page)
  for (const [title, planOn, colour] of [
    ['Late book', '2026-10-20', late],
    ['Near book', '2026-10-23', soon],
    ['Far book', '2026-11-30', quiet],
  ] as const) {
    const { id } = await apiPost(page, '/reading', { kind: 'book', title })
    const set = await page.request.patch(`/api/v1/reading/${id}`, {
      headers: WEB,
      data: { planOn },
    })
    expect(set.ok()).toBe(true)
    await page.goto('/reading')
    const day = { '2026-10-20': 'Oct 20', '2026-10-23': 'Oct 23', '2026-11-30': 'Nov 30' }[planOn]
    await expect(
      page.getByRole('main').getByRole('row', { name: title }).getByText(day, { exact: true }),
    ).toHaveCSS('color', colour)
  }
})

test('Awaiting reply on the workbench has the colour of the follow-up day', async ({ page }) => {
  const { late, soon, quiet } = COLOURS.light
  await registerFreshUser(page)
  const ada = await apiPost(page, '/people', { name: 'Ada Price' })
  const waits = [
    ['The lease', '2026-10-20', late],
    ['The keys', '2026-10-23', soon],
    ['The van', '2026-10-30', quiet],
  ] as const
  for (const [subject, followUpOn] of waits)
    await apiPost(page, '/communication', {
      direction: 'sent',
      channel: 'email',
      subject,
      parties: [{ type: 'person', id: ada.id, role: 'to' }],
      occurredAt: '2026-10-15T10:00:00Z',
      awaitingReply: true,
      followUpOn,
    })
  await page.goto('/')
  for (const [subject, , colour] of waits)
    await expect(
      page.locator('[data-awaiting]').filter({ hasText: subject }).getByText('7 days'),
    ).toHaveCSS('color', colour)
})
