import { expect, test, type Locator, type Page } from '@playwright/test'
import { apiPost, registerFreshUser, WEB } from './helpers'

type Logged = {
  parties: { role: string | null; name?: string; address?: string }[]
  attachments: string[]
}

async function form(page: Page) {
  await registerFreshUser(page)
  await apiPost(page, '/people', {
    givenName: 'Lena',
    familyName: 'Fischer',
    channels: [{ kind: 'email', value: 'lena@example.com' }],
  })
  await apiPost(page, '/people', { givenName: 'Priya', familyName: 'Nair' })
  await page.goto('/communication')
  await page.getByRole('main').getByRole('button', { name: 'Log a message' }).first().click()
  const pane = page.getByRole('dialog', { name: 'Log a message' })
  await pane.getByRole('combobox', { name: 'To' }).fill('lena')
  await pane.getByRole('option', { name: 'Lena Fischer' }).click()
  return pane
}

/** The one message logged, as the server has it. */
async function logged(page: Page): Promise<Logged> {
  const get = async (path: string) =>
    (await (await page.request.get(`/api/v1${path}`, { headers: WEB })).json()) as never
  const { threads } = (await get('/communication/threads?limit=5')) as { threads: { id: string }[] }
  expect(threads).toHaveLength(1)
  return ((await get(`/communication/threads/${threads[0]!.id}`)) as { messages: Logged[] })
    .messages[0]!
}
const stood = (m: Logged) => m.parties.map((p) => [p.role, p.address ?? p.name])

/** Why at the row itself; the head of the form names the row besides. */
const why = (pane: Locator) => pane.locator('[role=alert]:not([data-wrong-fields])')

test('an address typed on Cc and not picked is on the message', async ({ page }) => {
  const pane = await form(page)
  await pane.getByRole('button', { name: 'Cc', exact: true }).click()
  await pane.getByRole('combobox', { name: 'Cc' }).fill('boss@example.com')
  await expect(pane.getByRole('option')).toHaveCount(1)
  await pane.getByRole('textbox', { name: 'Subject' }).click()
  // Left, its list does not lie over the subject.
  await expect(pane.getByRole('option')).toHaveCount(0)
  await pane.getByRole('textbox', { name: 'Subject' }).fill('Contract')
  await pane.getByRole('button', { name: /^Save/ }).click()
  await expect(pane).toHaveCount(0)
  expect(stood(await logged(page))).toEqual([
    ['to', 'lena@example.com'],
    ['cc', 'boss@example.com'],
  ])
})

test('a full name typed is that person; a name no one has is kept and said', async ({ page }) => {
  const pane = await form(page)
  await pane.getByRole('button', { name: 'Bcc', exact: true }).click()
  const bcc = pane.getByRole('combobox', { name: 'Bcc' })
  await bcc.fill('Priy')
  await bcc.press('Control+Enter')
  await expect(why(pane)).toHaveText(
    'Pick “Priy” from the list, type the whole address, or clear it.',
  )
  await expect(bcc).toHaveValue('Priy')
  await expect(bcc).toHaveAttribute('aria-invalid', 'true')
  await expect(pane.getByRole('combobox', { name: 'To' })).not.toHaveAttribute('aria-invalid')
  // What is wrong is said under the row it is in, not under the last.
  const to = pane.getByRole('combobox', { name: 'To' })
  await bcc.fill('')
  await to.fill('Priy')
  await to.press('Control+Enter')
  await expect(why(pane)).toBeVisible()
  const said = (await why(pane).boundingBox())!
  expect(said.y).toBeGreaterThan((await to.boundingBox())!.y)
  expect(said.y).toBeLessThan((await bcc.boundingBox())!.y)
  await to.fill('')
  await bcc.fill('priya nair')
  await expect(why(pane)).toHaveCount(0)
  await bcc.press('Control+Enter')
  await expect(pane).toHaveCount(0)
  expect((await logged(page)).parties.map((p) => [p.role, p.name])).toEqual([
    ['to', 'Lena Fischer'],
    ['bcc', 'Priya Nair'],
  ])
})

for (const how of ['the button', 'Ctrl Enter', 'another field first'] as const)
  test(`a link typed and not entered is on the message: ${how}`, async ({ page }) => {
    const pane = await form(page)
    await pane.getByRole('button', { name: 'Add a link' }).click()
    const link = pane.getByRole('textbox', { name: 'Link' })
    await link.fill('example.com/c2.pdf')
    if (how === 'Ctrl Enter') await link.press('Control+Enter')
    else {
      if (how === 'another field first') {
        await pane.getByRole('textbox', { name: 'Subject' }).click()
        await expect(pane.getByText('example.com/c2.pdf')).toBeVisible()
      }
      await pane.getByRole('button', { name: /^Save/ }).click()
    }
    await expect(pane).toHaveCount(0)
    expect((await logged(page)).attachments).toEqual(['https://example.com/c2.pdf'])
  })

test('a link that is no address stays, says so and sends nothing; Esc drops it', async ({
  page,
}) => {
  const pane = await form(page)
  await pane.getByRole('button', { name: 'Add a link' }).click()
  const link = pane.getByRole('textbox', { name: 'Link' })
  await link.fill('the contract')
  await link.press('Control+Enter')
  await expect(why(pane)).toHaveText('Use a web address, like github.com/acme.')
  await expect(link).toHaveValue('the contract')
  await link.fill('example.com/dropped')
  await link.press('Escape')
  await expect(link).toHaveCount(0)
  await expect(pane.getByText('example.com/dropped')).toHaveCount(0)
  await pane.getByRole('textbox', { name: 'Subject' }).press('Control+Enter')
  await expect(pane).toHaveCount(0)
  expect((await logged(page)).attachments).toEqual([])
})

test('words typed in a box come back with the message put away', async ({ page }) => {
  const pane = await form(page)
  await pane.getByRole('button', { name: 'Cc', exact: true }).click()
  await pane.getByRole('combobox', { name: 'Cc' }).fill('boss@example.com')
  await pane.getByRole('button', { name: 'Close' }).click()
  await expect(pane).toHaveCount(0)
  await page.getByRole('main').getByRole('button', { name: 'Log a message' }).first().click()
  await expect(pane.getByRole('combobox', { name: 'Cc' })).toHaveValue('boss@example.com')
  // A call has one row: what was typed goes with it.
  await pane.getByRole('radio', { name: 'Call' }).click()
  await expect(pane.getByRole('combobox', { name: 'With' })).toHaveValue('boss@example.com')
})

test('refused, the list opens below what is wrong, and both are in sight', async ({ page }) => {
  const pane = await form(page)
  const to = pane.getByRole('combobox', { name: 'To' })
  await to.fill('Priy')
  await expect(pane.getByRole('option').first()).toBeVisible()
  await to.press('Control+Enter')
  await expect(pane.locator('[data-wrong-fields]')).toBeVisible()
  const under = async () => {
    const line = (await why(pane).boundingBox())!
    const list = (await pane.getByRole('listbox').boundingBox())!
    return Math.round(list.y - (line.y + line.height))
  }
  await expect.poll(under).toBe(6)
})

test.describe('someone not in People yet', () => {
  const names = async (page: Page) => {
    const got = await page.request.get('/api/v1/people', { headers: WEB })
    return ((await got.json()) as { people: { name: string }[] }).people.map((p) => p.name).sort()
  }

  test('is offered as a new person, and made once as the call with them is saved', async ({
    page,
  }) => {
    await registerFreshUser(page)
    await page.goto('/communication')
    await page.getByRole('main').getByRole('button', { name: 'Log a message' }).first().click()
    const pane = page.getByRole('dialog', { name: 'Log a message' })
    await pane.getByRole('radio', { name: 'Call' }).click()
    const box = pane.getByRole('combobox', { name: 'With' })
    await box.fill('Zoe Lind')
    await expect(pane.getByRole('option')).toHaveText(['New person “Zoe Lind”'])
    await box.press('Enter')
    await expect(box).toHaveValue('')
    await expect(pane.getByRole('button', { name: 'Remove Zoe Lind' })).toBeVisible()
    expect(await names(page)).toEqual([])

    // Refused once and sent again, there is still one of them.
    let refused = 0
    await page.route('**/api/v1/communication', (route) =>
      route.request().method() === 'POST' && refused++ === 0
        ? route.fulfill({ status: 500, json: { title: 'No' } })
        : route.fallback(),
    )
    const save = pane.getByRole('button', { name: /^Save/ })
    await save.click()
    await expect(pane.getByRole('alert')).toBeVisible()
    await save.click()
    await expect(pane).toHaveCount(0)
    expect((await logged(page)).parties.map((p) => p.name)).toEqual(['Zoe Lind'])
    expect(await names(page)).toEqual(['Zoe Lind'])
  })

  for (const how of ['the button', 'Ctrl Enter'] as const)
    test(`typed and not picked, nobody is made and the list opens: ${how}`, async ({ page }) => {
      const pane = await form(page)
      await pane.getByRole('radio', { name: 'Call' }).click()
      const box = pane.getByRole('combobox', { name: 'With' })
      await box.fill('Zoe Lind')
      if (how === 'Ctrl Enter') await box.press('Control+Enter')
      else {
        await pane.getByRole('textbox', { name: 'Subject' }).click()
        await expect(pane.getByRole('option')).toHaveCount(0)
        await pane.getByRole('button', { name: /^Save/ }).click()
      }
      await expect(why(pane)).toHaveText('Pick “Zoe Lind” from the list, or clear it.')
      await expect(pane.getByRole('option')).toHaveText(['New person “Zoe Lind”'])
      await expect(box).toBeFocused()
      expect(await names(page)).toEqual(['Lena Fischer', 'Priya Nair'])
      // The box, what is wrong and the list, one under the other.
      await expect
        .poll(async () => {
          const line = (await why(pane).boundingBox())!
          const list = (await pane.getByRole('listbox').boundingBox())!
          return list.y - (line.y + line.height)
        })
        .toBeGreaterThanOrEqual(0)
      await box.press('Enter')
      await expect(why(pane)).toHaveCount(0)
      await box.press('Control+Enter')
      await expect(pane).toHaveCount(0)
      expect((await logged(page)).parties.map((p) => p.name)).toEqual(['Lena Fischer', 'Zoe Lind'])
      expect(await names(page)).toEqual(['Lena Fischer', 'Priya Nair', 'Zoe Lind'])
    })

  test('half an address is nobody to pick', async ({ page }) => {
    const pane = await form(page)
    const to = pane.getByRole('combobox', { name: 'To' })
    await to.fill('boss@')
    await expect(pane.getByRole('option')).toHaveCount(0)
    await to.press('Control+Enter')
    await expect(why(pane)).toHaveText('Type the whole address, or clear it.')
  })

  test('stands last where others fit the words, and is added on a message there is', async ({
    page,
  }) => {
    await registerFreshUser(page)
    const priya = await apiPost<{ id: string }>(page, '/people', { name: 'Priya Nair' })
    const m = await apiPost<{ id: string }>(page, '/communication', {
      direction: 'sent',
      channel: 'call',
      parties: [{ type: 'person', id: priya.id, role: null }],
      body: 'The route.',
    })
    await page.goto(`/communication/${m.id}`)
    await page.getByRole('button', { name: 'Change With' }).click()
    const window = page.getByRole('dialog', { name: 'People' })
    const box = window.getByRole('combobox', { name: 'With' })
    await box.fill('Pri')
    await expect(window.getByRole('option')).toHaveText(['New person “Pri”'])
    await box.fill('')
    await window.getByRole('button', { name: 'Remove Priya Nair' }).click()
    await box.fill('Pri')
    await expect(window.getByRole('option').last()).toHaveText('New person “Pri”')
    await expect(window.getByRole('option')).toHaveCount(2)
    // Nothing is wrong while it is typed; Set says so, and saves nothing.
    await expect(window.getByRole('alert')).toHaveCount(0)
    const set = window.getByRole('button', { name: 'Set' })
    // The open list lies over Set: left, the box takes it away.
    await box.press('Tab')
    await expect(window.getByRole('option')).toHaveCount(0)
    await set.click()
    await expect(window.getByRole('alert')).toHaveText('Pick “Pri” from the list, or clear it.')
    await expect(box).toBeFocused()
    await expect(window.getByRole('option')).toHaveCount(2)
    await box.fill('Pria')
    await expect(window.getByRole('alert')).toHaveCount(0)
    await box.fill('Pri')
    await window.getByRole('option').last().click()
    expect(await names(page)).toEqual(['Priya Nair'])
    await set.click()
    await expect(window).toHaveCount(0)
    await expect.poll(async () => (await logged(page)).parties.map((p) => p.name)).toEqual(['Pri'])
    expect(await names(page)).toEqual(['Pri', 'Priya Nair'])
  })
})
