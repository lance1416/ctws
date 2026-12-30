import { expect, test, type Page } from '@playwright/test'
import { apiPost, gate, makeProject, pickOne, registerFreshUser, WEB } from './helpers'

const main = (page: Page) => page.getByRole('main')
const details = (page: Page) => main(page).getByRole('region', { name: 'Details' })
const row = (page: Page, name: string) => details(page).getByRole('group', { name, exact: true })
const box = (page: Page, name: string) => page.getByRole('dialog', { name })
const undo = (page: Page) => page.getByRole('button', { name: 'Undo' })
const isPhone = (page: Page) => (page.viewportSize()?.width ?? 1280) < 1024

const read = async (page: Page, id: string) =>
  (await (await page.request.get('/api/v1/people')).json()).people.find(
    (p: { id: string }) => p.id === id,
  )

/** Priya, with an address to write to and a job at Monzo, on her page. */
async function priya(page: Page) {
  await registerFreshUser(page, '/people')
  const monzo = await apiPost<{ id: string }>(page, '/organisations', { name: 'Monzo' })
  const { id } = await apiPost<{ id: string }>(page, '/people', {
    givenName: 'Priya',
    familyName: 'Nair',
    channels: [{ kind: 'email', value: 'priya@example.com', label: 'Work' }],
  })
  await page.request.put(`/api/v1/people/${id}/roles`, {
    headers: WEB,
    data: { roles: [{ organisationId: monzo.id, title: 'Engineer', from: '2024-02' }] },
  })
  await page.request.put('/api/v1/people/circles', {
    headers: WEB,
    data: { circles: [{ name: 'Climbing' }] },
  })
  await page.goto(`/people/${id}`)
  await expect(main(page).getByRole('heading', { level: 1, name: 'Priya Nair' })).toBeVisible()
  return { id, monzo: monzo.id }
}

async function add(page: Page, label: string) {
  if (!isPhone(page))
    return details(page)
      .getByRole('button', { name: `Add ${label.toLowerCase()}`, exact: true })
      .click()
  await details(page)
    .getByRole('button', { name: /^Add a detail/ })
    .click()
  await page.getByRole('dialog').getByRole('button', { name: label, exact: true }).click()
}

for (const width of [1440, 1100, 390]) {
  test.describe(`at ${width}`, () => {
    test.use({ viewport: { width, height: 900 } })

    test('a way to reach them is changed, added and taken away', async ({ page }) => {
      const { id } = await priya(page)
      const email = row(page, 'Work email')
      await expect(email.getByRole('link')).toHaveAttribute('href', 'mailto:priya@example.com')
      await email.getByRole('button', { name: 'Change work email' }).click()
      const window = box(page, 'Email')
      await expect(window.getByRole('textbox', { name: 'Email' })).toBeFocused()
      await window.getByRole('textbox', { name: 'Email' }).fill('nair@example.com')
      await page.keyboard.press('Enter')
      await expect(email.getByRole('link', { name: 'nair@example.com' })).toBeVisible()
      await expect(email.getByRole('button', { name: 'Change work email' })).toBeFocused()
      await undo(page).click()
      await expect(email.getByRole('link', { name: 'priya@example.com' })).toBeVisible()

      await add(page, 'Phone, email or link')
      const more = box(page, 'Phone, email or link')
      await more.getByRole('textbox', { name: 'Email' }).fill('not an address')
      await expect(more.getByRole('button', { name: 'Set', exact: true })).toBeDisabled()
      await more.getByRole('textbox', { name: 'Email' }).fill('home@example.com')
      await more.getByRole('textbox', { name: 'Label' }).fill('Home')
      await more.getByRole('button', { name: 'Set', exact: true }).click()
      await expect(row(page, 'Home email')).toBeVisible()

      await row(page, 'Home email').getByRole('button', { name: 'Change home email' }).click()
      await page.getByRole('button', { name: 'Remove the email' }).click()
      await expect(row(page, 'Home email')).toHaveCount(0)
      await expect
        .poll(async () => (await read(page, id)).channels)
        .toEqual([expect.objectContaining({ value: 'priya@example.com', label: 'Work' })])
    })

    test('a job is changed, and one at a new organisation makes it', async ({ page }) => {
      const { id } = await priya(page)
      const job = row(page, 'Works at')
      await expect(job).toContainText('Monzo')
      await expect(job).toContainText('Since Feb 2024')
      await job.getByRole('button', { name: 'Change works at' }).click()
      await box(page, 'Job')
        .getByRole('textbox', { name: 'Role 1', exact: true })
        .fill('Head of engineering')
      await box(page, 'Job').getByRole('button', { name: 'Set', exact: true }).click()
      await expect(job).toContainText('Head of engineering')

      await add(page, 'Another job')
      const more = box(page, 'Another job')
      await more.getByRole('combobox', { name: 'Organisation of job 1' }).fill('Ozone')
      await more.getByRole('textbox', { name: 'Role 1', exact: true }).fill('Adviser')
      await more.getByRole('button', { name: 'Set', exact: true }).click()
      await expect(row(page, 'Works at').filter({ hasText: 'Ozone' })).toContainText('Adviser')
      await expect
        .poll(async () =>
          (await read(page, id)).roles.map((r: { organisationName: string }) => r.organisationName),
        )
        .toEqual(expect.arrayContaining(['Monzo', 'Ozone']))
    })

    test('Change the job… on an organisation’s page opens the job on theirs', async ({ page }) => {
      const { id, monzo } = await priya(page)
      await page.goto('/people')
      await page.goto(`/organisations/${monzo}`)
      const role = box(page, 'Job').getByRole('textbox', { name: 'Role 1', exact: true })
      const job = row(page, 'Works at')

      await main(page)
        .getByRole('region', { name: 'Connections' })
        .getByRole('button', { name: 'More for Priya Nair' })
        .click()
      await page
        .getByRole('menuitem', { name: 'Change the job…' })
        .or(page.getByRole('dialog').getByRole('button', { name: 'Change the job…' }))
        .click()
      await expect(page).toHaveURL(new RegExp(`/people/${id}$`))
      await expect(role).toHaveValue('Engineer')
      await expect(box(page, 'Job').locator(':focus')).toHaveCount(1)
      await role.fill('Head of engineering')
      await page.keyboard.press('Enter')
      await expect(job).toContainText('Head of engineering')
      await expect(job.getByRole('button', { name: 'Change works at' })).toBeFocused()

      // Neither a reload nor the way back opens it again.
      await page.reload()
      await expect(job).toBeVisible()
      await expect(role).toHaveCount(0)
      await page.goBack()
      await expect(page).toHaveURL(new RegExp(`/organisations/${monzo}$`))
      await page.goForward()
      await expect(job).toBeVisible()
      await expect(role).toHaveCount(0)
    })

    test('circles, keeping in touch and gender are picked in place', async ({ page }) => {
      const { id } = await priya(page)
      await add(page, 'Circles')
      await box(page, 'Circles').getByRole('button', { name: 'Climbing' }).click()
      await box(page, 'Circles').getByRole('button', { name: 'Set', exact: true }).click()
      await expect(row(page, 'Circles')).toContainText('Climbing')

      await row(page, 'Keep in touch').getByRole('button').click()
      await page.getByRole('menuitemradio', { name: 'Every month' }).click()
      await expect(row(page, 'Keep in touch').getByRole('button')).toBeFocused()
      await expect(row(page, 'Keep in touch')).toContainText('Every month')

      await add(page, 'Gender')
      await page.getByRole('menuitemradio', { name: 'Female' }).click()
      await expect(row(page, 'Gender')).toContainText('Female')
      await expect
        .poll(async () => {
          const p = await read(page, id)
          return [p.circleIds.length, p.touchEvery, p.gender]
        })
        .toEqual([1, '1m', 'female'])
    })

    test('Undo of circles and of other names leaves a change made after', async ({ page }) => {
      const { id } = await priya(page)
      const [climbing] = (await (await page.request.get('/api/v1/people/circles')).json()).circles
      await add(page, 'Circles')
      await box(page, 'Circles').getByRole('button', { name: 'Climbing' }).click()
      await box(page, 'Circles').getByRole('button', { name: 'Set', exact: true }).click()
      await expect(undo(page)).toBeVisible()
      // Another page puts them in one more.
      const change = async (data: object) => {
        const res = await page.request.patch(`/api/v1/people/${id}`, { headers: WEB, data })
        expect(res.ok(), await res.text()).toBe(true)
      }
      const put = await page.request.put('/api/v1/people/circles', {
        headers: WEB,
        data: { circles: [climbing, { name: 'Choir' }].map(({ id, name }) => ({ id, name })) },
      })
      const choir = (await put.json()).circles[1].id
      await change({ circleIds: [climbing.id, choir] })
      await undo(page).click()
      await expect.poll(async () => (await read(page, id)).circleIds).toEqual([choir])
      await expect(row(page, 'Circles')).toContainText('Choir')

      await add(page, 'Other names')
      await page.getByRole('textbox', { name: 'Other name 1', exact: true }).fill('Pri')
      await page.keyboard.press('Enter')
      await expect(undo(page)).toBeVisible()
      await change({ aliases: [{ name: 'Pri' }, { name: 'Nana', label: 'Family' }] })
      await undo(page).click()
      await expect
        .poll(async () => (await read(page, id)).aliases.map((a: { name: string }) => a.name))
        .toEqual(['Nana'])
    })

    test('a birthday, a city, a time zone and other names are written in place', async ({
      page,
    }) => {
      const { id } = await priya(page)
      await add(page, 'Birthday')
      const day = box(page, 'Birthday')
      await day.locator('[data-cell]').getByText('9', { exact: true }).first().click()
      await day.getByRole('button', { name: 'Set', exact: true }).click()
      await expect(row(page, 'Birthday')).toContainText(/ 9$|9/)

      await add(page, 'Time zone')
      await page.getByRole('combobox', { name: 'Time zone' }).fill('Asia/Tokyo')
      await page.keyboard.press('Enter')
      await expect(row(page, 'Time zone')).toContainText('Asia/Tokyo')

      await add(page, 'Other names')
      await page.getByRole('textbox', { name: 'Other name 1', exact: true }).fill('Pri')
      await page.keyboard.press('Enter')
      await expect(row(page, 'Other names')).toContainText('Pri')

      await expect
        .poll(async () => {
          const p = await read(page, id)
          return [p.birthday?.day, p.timeZone, p.aliases[0]?.name]
        })
        .toEqual([9, 'Asia/Tokyo', 'Pri'])
    })

    test('the name is changed in the head, or in its parts', async ({ page }) => {
      const { id } = await priya(page)
      await main(page)
        .getByRole('button', { name: /Priya Nair/ })
        .first()
        .click()
      await main(page).getByRole('textbox', { name: 'Name' }).fill('Priya Anjali Nair')
      await page.keyboard.press('Enter')
      await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Priya Anjali Nair')
      await undo(page).click()
      await expect
        .poll(async () => {
          const p = await read(page, id)
          return [p.givenName, p.middleName, p.familyName]
        })
        .toEqual(['Priya', null, 'Nair'])

      await page.getByRole('button', { name: 'More', exact: true }).last().click()
      await page
        .getByRole('menuitem', { name: 'First and last name…' })
        .or(page.getByRole('dialog').getByRole('button', { name: 'First and last name…' }))
        .click()
      const parts = page.getByRole('dialog', { name: 'First and last name' })
      await parts.getByRole('textbox', { name: 'Given name' }).fill('Priya Anjali')
      await expect(parts.locator('[data-name-preview]')).toHaveText(
        'Shown as Priya Anjali Nair. Sorted under N.',
      )
      await page.keyboard.press('Enter')
      await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Priya Anjali Nair')
      await expect.poll(async () => (await read(page, id)).givenName).toBe('Priya Anjali')

      // A middle name needs no family name; a family name alone is the name they go by.
      const reopen = async () => {
        await page.getByRole('button', { name: 'More', exact: true }).last().click()
        await page
          .getByRole('menuitem', { name: 'First and last name…' })
          .or(page.getByRole('dialog').getByRole('button', { name: 'First and last name…' }))
          .click()
      }
      const names = async () => {
        const p = await read(page, id)
        return [p.givenName, p.middleName, p.familyName]
      }
      await reopen()
      await parts.getByRole('textbox', { name: 'Middle name' }).fill('Devi')
      await parts.getByRole('textbox', { name: 'Family name' }).fill('')
      await page.keyboard.press('Enter')
      await expect.poll(names).toEqual(['Priya Anjali', 'Devi', null])
      await reopen()
      await parts.getByRole('textbox', { name: 'Given name' }).fill('')
      await parts.getByRole('textbox', { name: 'Middle name' }).fill('')
      await parts.getByRole('textbox', { name: 'Family name' }).fill('Nair')
      await page.keyboard.press('Enter')
      await expect.poll(names).toEqual(['Nair', null, null])
    })

    test('notes are written on the page and kept', async ({ page }) => {
      const { id } = await priya(page)
      await add(page, 'Notes')
      await details(page).locator('[data-markdown-editor] .cm-content').waitFor()
      await page.keyboard.type('Prefers mornings')
      await expect.poll(async () => (await read(page, id)).note).toBe('Prefers mornings')
    })

    test('everything with them is in one list, whatever ties it to them', async ({ page }) => {
      const { id } = await priya(page)
      const project = await makeProject(page, 'Job hunt')
      await apiPost(page, '/relations', {
        from: { type: 'project', id: project },
        to: { type: 'person', id },
      })
      const book = await apiPost(page, '/reading', { kind: 'book', title: 'Dune' })
      await page.request.patch(`/api/v1/reading/${book.id}`, {
        headers: WEB,
        data: { recommendedById: id },
      })
      await apiPost(page, '/communication', {
        direction: 'received',
        channel: 'email',
        subject: 'A reference',
        parties: [{ type: 'person', id, role: 'from' }],
      })
      await page.reload()
      const list = main(page).getByRole('region', { name: 'Connections' })
      for (const name of ['Job hunt', 'A reference', 'Dune'])
        await expect(list.getByText(name, { exact: true }).first()).toBeVisible()
      const log = main(page).getByRole('button', { name: /^Log( |$)/ })
      await log.first().click()
      await expect(page.getByRole('dialog', { name: 'Log a message' })).toContainText('Priya Nair')
    })
  })
}

test('what the server does not take is said at the one that was changed', async ({ page }) => {
  await priya(page)
  const channels = '**/api/v1/people/*/channels/*'
  await page.route(channels, (r) =>
    r.request().method() === 'PATCH' ? r.fulfill({ status: 500, json: {} }) : r.fallback(),
  )
  await row(page, 'Work email').getByRole('button', { name: 'Change work email' }).click()
  await page.getByRole('textbox', { name: 'Email' }).fill('nair@example.com')
  await page.keyboard.press('Enter')
  await expect(row(page, 'Work email')).toContainText('Not saved: nair@example.com')
  await expect(row(page, 'Work email').getByRole('link')).toHaveText('priya@example.com')
  await page.unroute(channels)
  await row(page, 'Work email')
    .getByRole('button', { name: /^Try again/ })
    .click()
  await expect(row(page, 'Work email').getByRole('link')).toHaveText('nair@example.com')
})

/** Adds an address to write to, of no label. */
async function addEmail(page: Page, address: string) {
  await add(page, 'Phone, email or link')
  const more = box(page, 'Phone, email or link')
  await more.getByRole('textbox', { name: 'Email' }).fill(address)
  await more.getByRole('button', { name: 'Set' }).click()
  await expect(more).toHaveCount(0)
}
const addresses = async (page: Page, id: string) =>
  (await read(page, id)).channels.map((c: { value: string }) => c.value)

test('addresses added while the first is on its way are all kept', async ({ page }) => {
  const { id } = await priya(page)
  const held = gate()
  let sent = 0
  await page.route('**/api/v1/people/*/channels', async (r) => {
    if (sent++ === 0) await held.wait
    await r.fallback()
  })
  const made = ['one@example.com', 'two@example.com', 'three@example.com']
  for (const address of made) await addEmail(page, address)
  for (const name of made) await expect(details(page).getByRole('link', { name })).toBeVisible()
  held.open()
  await expect.poll(() => addresses(page, id)).toEqual(['priya@example.com', ...made])
  await expect(details(page).getByRole('alert')).toHaveCount(0)
})

test('an address that was not saved is said until it is, whatever else is added', async ({
  page,
}) => {
  const { id } = await priya(page)
  let isDown = true
  await page.route('**/api/v1/people/*/channels', (r) =>
    isDown && r.request().postData()?.includes('one@')
      ? r.fulfill({ status: 500, json: {} })
      : r.fallback(),
  )
  await addEmail(page, 'one@example.com')
  const said = details(page).getByText('Not saved: one@example.com')
  await expect(said).toBeVisible()
  await addEmail(page, 'two@example.com')
  await expect.poll(() => addresses(page, id)).toEqual(['priya@example.com', 'two@example.com'])
  await expect(said).toBeVisible()
  isDown = false
  await row(page, 'Email')
    .filter({ hasText: 'Not saved' })
    .getByRole('button', { name: /^Try again/ })
    .click()
  await expect
    .poll(() => addresses(page, id))
    .toEqual(['priya@example.com', 'two@example.com', 'one@example.com'])
  await expect(said).toHaveCount(0)
})

test('on a phone they are called, texted and written to from under the name', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await priya(page)
  await expect(main(page).getByRole('link', { name: 'Email', exact: true })).toHaveAttribute(
    'href',
    'mailto:priya@example.com',
  )
  await expect(main(page).getByText('Text', { exact: true })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
})

test('on a phone a list opened from the small window lies over it, and what was typed stays', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await priya(page)
  await main(page).getByRole('button', { name: 'Add a detail' }).click()
  await page
    .getByRole('dialog')
    .getByRole('button', { name: 'Phone, email or link', exact: true })
    .click()
  const window = page.getByRole('dialog', { name: 'Phone, email or link' })
  await window.getByRole('textbox', { name: 'Label' }).fill('Desk')
  await pickOne(window, 'Type', 'Phone')
  await window.getByRole('button', { name: /^Country: / }).click()
  const sheet = page.getByRole('dialog', { name: 'Country' })
  await expect(sheet.getByRole('option').first()).toBeVisible()
  // Every row in sight can be pressed: nothing lies over the list.
  await expect
    .poll(() =>
      sheet.getByRole('listbox').evaluate((list) => {
        const { left, right, top, bottom } = list.getBoundingClientRect()
        const inside = (x: number, y: number) => list.contains(document.elementFromPoint(x, y))
        return [0.1, 0.3, 0.5, 0.7, 0.9].every((part) =>
          inside(left + (right - left) * 0.7, top + (bottom - top) * part),
        )
      }),
    )
    .toBe(true)
  await sheet.getByRole('combobox', { name: 'Find a country' }).fill('chi')
  await sheet.getByRole('option', { name: /^China/ }).click()
  await expect(sheet).toHaveCount(0)
  await expect(window.getByRole('button', { name: /^Country: / })).toHaveText('CN +86')
  await expect(window.getByRole('textbox', { name: 'Label' })).toHaveValue('Desk')
})

test('the panel has the whole of them, and changes it there', async ({ page }) => {
  const { id } = await priya(page)
  await page.goto(`/people?inspect=person:${id}`)
  const panel = page.getByRole('complementary', { name: 'Inspector' })
  await panel.getByRole('button', { name: 'Change work email' }).click()
  await page.getByRole('textbox', { name: 'Email' }).fill('nair@example.com')
  await page.keyboard.press('Enter')
  await expect(panel.getByRole('link', { name: 'nair@example.com' })).toBeVisible()
  await expect(panel.getByRole('region', { name: 'Connections' })).toBeVisible()
  await expect(panel.getByRole('group', { name: 'Works at' })).toContainText('Monzo')
})

test('from an organisation in the panel, Change the job… goes to their page', async ({ page }) => {
  const { id, monzo } = await priya(page)
  await page.goto(`/today?inspect=organisation:${monzo}`)
  const panel = page.getByRole('complementary', { name: 'Inspector' })
  await panel.getByRole('button', { name: 'More for Priya Nair' }).click()
  await page.getByRole('menuitem', { name: 'Change the job…' }).click()
  await expect(page).toHaveURL(new RegExp(`/people/${id}$`))
  await expect(box(page, 'Job').getByRole('textbox', { name: 'Role 1', exact: true })).toHaveValue(
    'Engineer',
  )
})

test('the old address of an edit is the page, and Back goes over nothing', async ({ page }) => {
  const { id } = await priya(page)
  const book = await apiPost(page, '/reading', { kind: 'book', title: 'Dune' })
  for (const at of [`/people/${id}`, `/reading/${book.id}`]) {
    await page.goto('/today')
    await page.goto(`${at}/edit`)
    await expect(page).toHaveURL(new RegExp(`${at}$`))
    await page.goBack()
    await expect(page).toHaveURL(/\/today$/)
  }
})
