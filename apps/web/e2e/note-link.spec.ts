import { expect, test, type Page } from '@playwright/test'
import { apiPost, makeProject, makeTask, registerFreshUser, serverTasks } from './helpers'

/**
 * The link button of a note, and Ctrl Shift K: they ask for the address and the name, and what is
 * put in the text is always a link that opens.
 */
const PAY = 'https://example.com/pay'

const note = (page: Page) => page.getByRole('textbox', { name: 'Note', exact: true })
const asks = (page: Page, name = 'Add a link') => page.getByRole('dialog', { name })
const address = (page: Page) => page.getByRole('textbox', { name: 'Address' })
const named = (page: Page) => page.getByRole('textbox', { name: 'Name (optional)' })
const row = (page: Page) => page.getByRole('toolbar', { name: 'Formatting' })
const link = (page: Page) => row(page).getByRole('button', { name: 'Link' })

async function open(page: Page, body: string): Promise<() => Promise<string>> {
  await registerFreshUser(page)
  const { id } = await apiPost(page, '/notes', { title: 'Bills', body })
  await page.goto(`/notes/${id}`)
  await expect(page.locator('[data-markdown-editor] .cm-content')).toBeVisible()
  return async () =>
    ((await (await page.request.get(`/api/v1/notes/${id}`)).json()) as { body: string }).body
}

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test('the button asks for the address, and the words go on after the link', async ({ page }) => {
    const kept = await open(page, '')
    await note(page).tap()
    await page.keyboard.type('Pay here: ')
    await link(page).tap()
    await expect(address(page)).toBeFocused()
    await page.keyboard.type('example.com/pay')
    await asks(page).getByRole('button', { name: 'Add', exact: true }).tap()
    await expect(asks(page)).toHaveCount(0)
    await expect(note(page)).toBeFocused()
    await page.keyboard.type(' today')
    await expect.poll(kept).toBe(`Pay here: ${PAY} today`)
    await expect(link(page)).toBeVisible()
  })

  test('put away, or given words that are no address, it leaves the text as it was', async ({
    page,
  }) => {
    const kept = await open(page, '')
    await note(page).tap()
    await page.keyboard.type('Pay')
    await link(page).tap()
    await expect(asks(page).getByRole('button', { name: 'Add', exact: true })).toBeDisabled()
    await address(page).fill('the bill')
    await page.keyboard.press('Enter')
    await expect(asks(page).getByRole('alert')).toHaveText(
      'Use a web address, like github.com/acme.',
    )
    await asks(page).getByRole('button', { name: 'Cancel' }).tap()
    await expect(note(page)).toBeFocused()
    await page.keyboard.type('!')
    await expect.poll(kept).toBe('Pay!')
  })

  test('full screen has the buttons at its foot, and the link is asked for over it', async ({
    page,
  }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, 'Move')
    const task = await makeTask(page, pid, 'Pick a mover')
    await page.goto(`/projects/${pid}?task=${task}`)
    await page.getByRole('button', { name: 'Full screen' }).tap()
    const text = page.getByRole('textbox', { name: 'Writing' })
    await expect(text).toBeFocused()
    await expect(row(page)).toHaveCount(1)
    await expect
      .poll(async () => {
        const box = (await row(page).boundingBox())!
        return box.y + box.height
      })
      .toBe(844)
    await row(page).getByRole('button', { name: 'List' }).tap()
    await page.keyboard.type('Pay ')
    await link(page).tap()
    await address(page).fill(PAY)
    await named(page).fill('here')
    await page.keyboard.press('Enter')
    await expect(text).toBeFocused()
    await page.keyboard.type(' now')
    await expect
      .poll(async () => {
        const res = await page.request.get(`/api/v1/tasks/${task}`)
        return ((await res.json()) as { notes: string }).notes
      })
      .toBe(`- Pay [here](${PAY}) now`)
  })
})

test('Ctrl Shift K makes the picked words the link, and changes the one it is in', async ({
  page,
}) => {
  const kept = await open(page, 'Pay here')
  await note(page).click()
  await page.keyboard.press('End')
  for (let i = 0; i < 4; i++) await page.keyboard.press('Shift+ArrowLeft')
  await page.keyboard.press('ControlOrMeta+Shift+K')
  await expect(named(page)).toHaveValue('here')
  await expect(address(page)).toBeFocused()
  await page.keyboard.type(PAY)
  await page.keyboard.press('Enter')
  await expect.poll(kept).toBe(`Pay [here](${PAY})`)

  await page.keyboard.press('ArrowLeft')
  await page.keyboard.press('ControlOrMeta+Shift+K')
  await expect(asks(page, 'Edit link')).toBeVisible()
  await expect(address(page)).toHaveValue(PAY)
  await address(page).fill(`${PAY}/2`)
  await page.keyboard.press('Enter')
  await expect.poll(kept).toBe(`Pay [here](${PAY}/2)`)
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(kept).toBe(`Pay [here](${PAY})`)
})

test('on a computer it is over full screen too', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Move')
  const task = await makeTask(page, pid, 'Pick a mover')
  await page.goto(`/projects/${pid}?task=${task}`)
  await page.getByRole('button', { name: 'Full screen' }).click()
  await expect(page.getByRole('textbox', { name: 'Writing' })).toBeFocused()
  await page.keyboard.press('ControlOrMeta+Shift+K')
  // Pressed, so nothing lies over it.
  await address(page).click()
  await page.keyboard.type(PAY)
  await asks(page).getByRole('button', { name: 'Add', exact: true }).click()
  await expect(page.getByRole('textbox', { name: 'Writing' })).toContainText(PAY)
  await expect(page.getByRole('textbox', { name: 'Writing' })).toBeFocused()
  await page.keyboard.press('ControlOrMeta+Shift+K')
  await address(page).click()
  await page.keyboard.press('Escape')
  await expect(address(page)).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Leave full screen' })).toBeVisible()
})

/** Full screen with the editor's code held back, so its text box stands in till `arrive`. */
async function openHeld(page: Page) {
  let release = () => {}
  const held = new Promise<void>((r) => (release = r))
  await page.route(/MarkdownEditor/, async (route) => {
    await held
    await route.continue()
  })
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Move')
  const task = await makeTask(page, pid, 'Pick a mover')
  await page.goto(`/projects/${pid}?task=${task}`)
  await page.getByRole('button', { name: 'Full screen' }).click()
  await expect(page.locator('textarea[aria-label="Writing"]')).toBeFocused()
  const kept = async () => {
    const res = await page.request.get(`/api/v1/tasks/${task}`)
    return ((await res.json()) as { notes: string }).notes
  }
  return { pid, kept, text: page.locator('.cm-content[aria-label="Writing"]'), arrive: release }
}

test.describe('a key pressed before the editor has arrived', () => {
  test('for a link, it asks once it has', async ({ page }) => {
    const { text, arrive } = await openHeld(page)
    await page.keyboard.type('Pay ')
    await page.keyboard.press('ControlOrMeta+Shift+K')
    arrive()
    await expect(address(page)).toBeFocused()
    await page.keyboard.type(PAY)
    await page.keyboard.press('Enter')
    await expect(text).toBeFocused()
    await page.keyboard.type(' now')
    await expect(text).toHaveText(`Pay ${PAY} now`)
  })

  test('for a link, and words after it: the writing goes on, and nothing asks', async ({
    page,
  }) => {
    const { text, arrive } = await openHeld(page)
    await page.keyboard.type('Pay')
    await page.keyboard.press('ControlOrMeta+Shift+K')
    await page.keyboard.type(' the bill')
    arrive()
    await expect(text).toBeFocused()
    // Into the text, and not into what asks.
    await page.keyboard.type(' now')
    await expect(text).toHaveText('Pay the bill now')
    await expect(asks(page)).toHaveCount(0)
  })

  test('for a task, its line becomes one with the words put after', async ({ page }) => {
    const { pid, kept, text, arrive } = await openHeld(page)
    await page.keyboard.type('Buy boxes')
    await page.keyboard.press('ControlOrMeta+Shift+Enter')
    await page.keyboard.type(' today')
    await page.keyboard.press('Enter')
    await page.keyboard.type('Then rest')
    arrive()
    await expect(text).toBeFocused()
    await expect
      .poll(async () => (await serverTasks(page, pid)).map((t) => t.title).sort())
      .toEqual(['Buy boxes today', 'Pick a mover'])
    await expect
      .poll(kept)
      .toMatch(/^Buy boxes today \[@Buy boxes today\]\(ctws:\/\/task\/[\da-f-]{36}\)\nThen rest$/)
  })

  for (const { presses, becomes } of [
    { presses: 1, becomes: 'Pay **now**!' },
    { presses: 2, becomes: 'Pay now!' },
  ])
    test(`for bold, ${presses} of them: ${becomes}`, async ({ page }) => {
      const { kept, text, arrive } = await openHeld(page)
      await page.keyboard.type('Pay now')
      for (let i = 0; i < 3; i++) await page.keyboard.press('Shift+ArrowLeft')
      for (let i = 0; i < presses; i++) await page.keyboard.press('ControlOrMeta+b')
      arrive()
      await expect(text).toBeFocused()
      await page.keyboard.press('End')
      await page.keyboard.type('!')
      await expect.poll(kept).toBe(becomes)
    })
})

test('a link asked for in a form does not send the form', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/communication')
  await page.getByRole('main').getByRole('button', { name: /^Log/ }).first().click()
  const form = page.getByRole('form', { name: 'Log a message' })
  const said = form.getByRole('textbox', { name: 'What was said' })
  await said.click()
  await expect(form.locator('.cm-content')).toBeFocused()
  await page.keyboard.press('ControlOrMeta+Shift+K')
  await address(page).fill(PAY)
  await page.keyboard.press('Enter')
  await expect(said).toContainText(PAY)
  await expect(said).toBeFocused()
  await expect(form.getByRole('alert')).toHaveCount(0)
})

test('the line’s menu and search ask for a link, and say its key', async ({ page }) => {
  const kept = await open(page, 'Pay here\n\nSee [the bill](https://example.com/pay) too')
  await note(page).getByText('Pay here').click()
  await page.keyboard.press('End')
  await page.getByRole('button', { name: 'This line' }).click()
  const add = page.getByRole('menuitem', { name: /^Add a link…/ })
  await expect(add).toContainText(/Shift.*K/)
  await add.click()
  await expect(asks(page)).toBeVisible()
  await expect(address(page)).toBeFocused()
  await address(page).fill('example.com/now')
  await page.keyboard.press('Enter')
  await expect(note(page)).toBeFocused()
  await page.keyboard.type(' or later')
  await expect.poll(kept).toContain('Pay here https://example.com/now or later\n')

  // On a link, both say that it is changed.
  await note(page).getByText('the bill').click()
  await page.keyboard.press('ControlOrMeta+k')
  await page.getByRole('combobox', { name: 'Search' }).fill('>link')
  const edit = page.getByRole('option', { name: /^Edit link…/ })
  await expect(edit).toContainText(/Shift.*K/)
  await edit.click()
  await expect(asks(page, 'Edit link')).toBeVisible()
  await expect(address(page)).toHaveValue(PAY)
  await address(page).fill('example.com/paid')
  await page.keyboard.press('Enter')
  await expect(note(page)).toBeFocused()
  await expect.poll(kept).toContain('See [the bill](https://example.com/paid) too')
})
