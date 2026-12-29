import { expect, test, type Page } from '@playwright/test'
import { dayOffset } from './days'
import { lunarYear, pickLunarDay, registerFreshUser, WEB, apiPost } from './helpers'

async function person(page: Page, name: string, birthday?: unknown, circle?: string) {
  const res = await apiPost(page, '/people', {
    name,
    ...(birthday ? { birthday } : {}),
    ...(circle ? { circle } : {}),
  })
  return res.id
}

/** The month and day `n` days from today, in the runner's zone -- which is the account's. */
function monthDay(offset: number): { month: number; day: number } {
  const [, m, d] = dayOffset(offset).split('-').map(Number) as [number, number, number]
  return { month: m, day: d }
}

// What else a day means (the zodiac, the sign, the hour) is shown only in the form's preview.
test('a lunar birthday reads as its day, its lunar date and the age it turns', async ({ page }) => {
  await registerFreshUser(page)
  const id = await person(page, '周楠', {
    calendar: 'lunar',
    year: 1991,
    month: 9,
    day: 3,
    hourBranch: 6,
  })
  await page.goto(`/people/${id}`)
  const day = page.getByRole('region', { name: 'Birthday' })
  await expect(day).toContainText('九月初三')
  await expect(day).toContainText(/Turns \d+/)
  await expect(day).not.toContainText('羊')

  await page.goto(`/people/${id}/edit`)
  const preview = page.getByTestId('birthday-preview')
  await expect(preview).toContainText('午时')
  await expect(preview).toContainText('羊')
  await expect(preview).toContainText('天秤')
})

test('a birthday without a year says so', async ({ page }) => {
  await registerFreshUser(page)
  const id = await person(page, '蒋老师', { calendar: 'lunar', month: 9, day: 3 })
  await page.goto(`/people/${id}`)
  const day = page.getByRole('region', { name: 'Birthday' })
  await expect(day).toContainText('九月初三')
  await expect(day).toContainText('Year not known')
})

test('a lunar birthday shows its conversion and fallback as it is written', async ({ page }) => {
  await registerFreshUser(page)
  const id = await person(page, '外婆')
  await page.goto(`/people/${id}/edit`)
  // The year moves the lunar grid to that year's months, through the server's conversion.
  await lunarYear(page, '1944')
  await pickLunarDay(page, '十二月', '三十')
  // The server computes the preview, so this waits on a response, not a local string.
  const preview = page.getByTestId('birthday-preview')
  // The solar day as the app writes dates, not the wire format.
  await expect(preview).toContainText('Feb 12, 1945')
  await expect(preview).toContainText('猴')
  await expect(preview).toContainText('has 29 days')
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect(page).toHaveURL(new RegExp(`/people/${id}$`))
  await expect(page.getByRole('region', { name: 'Birthday' })).toContainText('十二月')
})

test('a day that year does not have makes the preview say which part fails', async ({ page }) => {
  await registerFreshUser(page)
  const id = await person(page, '赵姨')
  await page.goto(`/people/${id}/edit`)
  // The grid offers only days that exist; a day can stop existing when the year changes under it.
  await lunarYear(page, '1944')
  await pickLunarDay(page, '十二月', '三十')
  await page.getByRole('textbox', { name: 'Year' }).fill('1993')
  await expect(page.getByTestId('birthday-preview')).toContainText(
    '十二月 has 29 days in 1993, so there is no 三十.',
  )
  // The server would refuse it, so Save says so; the year it happened in brings it back.
  await page.getByRole('button', { name: /^Save/ }).click()
  const wrong = page.locator('[data-wrong-fields]')
  await expect(wrong).toHaveText('Not saved yet:Birthday')
  await expect(page).toHaveURL(/\/edit$/)
  await page.getByRole('textbox', { name: 'Year' }).fill('1944')
  await expect(wrong).toHaveCount(0)
})

// Pressed key by key: `fill` puts all four digits in at once, which no one's fingers do.
test('the birth year is typed key by key, and the calendar and the year are one', async ({
  page,
}) => {
  await registerFreshUser(page)
  const id = await person(page, '周楠')
  await page.goto(`/people/${id}/edit`)
  const block = page.getByRole('region', { name: 'Birthday' })
  await page.getByRole('checkbox', { name: 'Year not known' }).uncheck()
  const year = block.getByRole('textbox', { name: 'Year' })
  await year.press('ArrowRight')
  await page.keyboard.press('Backspace')
  await expect(year).toHaveValue(/^\d{3}$/)
  // Left unfinished, it is the calendar's year again.
  await page.keyboard.press('Tab')
  await expect(year).toHaveValue(/^\d{4}$/)
  await year.press('ControlOrMeta+a')
  await page.keyboard.press('Backspace')
  await expect(year).toHaveValue('')
  await page.keyboard.type('1988')
  await expect(year).toHaveValue('1988')

  await block.getByRole('button', { name: /^Month/ }).click()
  await page.getByRole('menuitemradio', { name: 'Dec' }).click()
  await block.locator('[data-cell="1988-12-15"]').click()
  await expect(page.getByTestId('birthday-preview')).toContainText('Dec 15, 1988')
  // Paging over the year's end takes the year along.
  await block.getByRole('button', { name: 'Next month' }).click()
  await expect(year).toHaveValue('1989')

  // Chosen from the list, a day already picked keeps its day.
  await block.getByRole('button', { name: 'Choose a year' }).click()
  await page.getByRole('menuitemradio', { name: '1990' }).click()
  await expect(page.getByTestId('birthday-preview')).toContainText('Dec 15, 1990')
  await page.getByRole('button', { name: /^Save/ }).click()
  await expect(page).toHaveURL(new RegExp(`/people/${id}$`))
  await page.goto(`/people/${id}/edit`)
  await expect(year).toHaveValue('1990')
  await expect(block.locator('[data-cell="1990-12-15"]')).toHaveAttribute('aria-pressed', 'true')
})

// Paged past the year's end, the box shows a year the birthday is not in yet: naming that year,
// from the list or by typing it, moves the birthday to it. Paging alone moves nothing.
for (const calendar of ['solar', 'lunar'] as const) {
  const next = calendar === 'solar' ? 'Next month' : 'Next lunar month'
  // The 15th of the twelfth month of 1989, by the solar calendar.
  const moved = calendar === 'solar' ? 'Dec 15, 1989' : 'Jan 11, 1990'
  const open = async (page: Page) => {
    await registerFreshUser(page)
    const id = await person(page, '周楠', { calendar, year: 1988, month: 12, day: 15 })
    await page.goto(`/people/${id}/edit`)
    const year = page.getByRole('textbox', { name: 'Year' })
    await expect(year).toHaveValue('1988')
    await page.getByRole('button', { name: next, exact: true }).click()
    await expect(year).toHaveValue('1989')
    return { id, year }
  }
  const savedYear = async (page: Page, id: string) => {
    await page.getByRole('button', { name: /^Save/ }).click()
    await expect(page).toHaveURL(new RegExp(`/people/${id}$`))
    const res = await page.request.get(`/api/v1/people/${id}`, { headers: WEB })
    const { birthday } = (await res.json()) as { birthday: Record<string, unknown> }
    return birthday
  }

  test(`the year shown after paging is taken when picked: ${calendar}`, async ({ page }) => {
    const { id } = await open(page)
    await page.getByRole('button', { name: 'Choose a year' }).click()
    await page.getByRole('menuitemradio', { name: '1989' }).click()
    await expect(page.getByTestId('birthday-preview')).toContainText(moved)
    expect(await savedYear(page, id)).toMatchObject({ calendar, year: 1989, month: 12, day: 15 })
  })

  test(`the year shown after paging is taken when typed: ${calendar}`, async ({ page }) => {
    const { id, year } = await open(page)
    await year.press('ControlOrMeta+a')
    await page.keyboard.type('1989')
    await expect(page.getByTestId('birthday-preview')).toContainText(moved)
    expect(await savedYear(page, id)).toMatchObject({ calendar, year: 1989, month: 12, day: 15 })
  })

  test(`paging alone leaves the birthday where it was: ${calendar}`, async ({ page }) => {
    const { id } = await open(page)
    await page.getByRole('textbox', { name: 'Given name' }).fill('楠楠')
    expect(await savedYear(page, id)).toMatchObject({ calendar, year: 1988, month: 12, day: 15 })
  })
}

// The calendar goes no further than the years a birth may have, by its arrows or by the days of
// the month beside.
for (const { calendar, page: unit, from, out } of [
  { calendar: 'solar', page: 'month', from: { month: 2, year: 1850 }, out: '1849-12-31' },
  { calendar: 'solar', page: 'month', from: { month: 11, year: 2200 }, out: '2201-01-01' },
  { calendar: 'lunar', page: 'lunar month', from: { month: 2, year: 1850 }, out: null },
  { calendar: 'lunar', page: 'lunar month', from: { month: 11, year: 2200 }, out: null },
] as const) {
  const [on, back] = from.year === 1850 ? ['Previous', 'Next'] : ['Next', 'Previous']
  test(`a ${calendar} birthday's paging stops with the year ${from.year}`, async ({ page }) => {
    await registerFreshUser(page)
    const id = await person(page, '周楠', { calendar, ...from, day: 5 })
    await page.goto(`/people/${id}/edit`)
    const further = page.getByRole('button', { name: `${on} ${unit}`, exact: true })
    await further.click()
    await expect(page.getByRole('button', { name: /^Month/ })).toContainText(
      { 'solar 1850': 'Jan', 'solar 2200': 'Dec', 'lunar 1850': '正月', 'lunar 2200': '十二月' }[
        `${calendar} ${from.year}`
      ],
    )
    await expect(further).toBeDisabled()
    await expect(page.getByRole('textbox', { name: 'Year' })).toHaveValue(String(from.year))
    if (out) await expect(page.locator(`[data-cell="${out}"]`)).toBeDisabled()
    await page.getByRole('button', { name: `${back} ${unit}`, exact: true }).click()
    await expect(further).toBeEnabled()
  })
}

test('a request refused for its form is not read out in the preview', async ({ page }) => {
  await registerFreshUser(page)
  const id = await person(page, '周楠', { calendar: 'solar', year: 1988, month: 12, day: 15 })
  const raw = 'querystring/year Too big: expected number to be <=2200'
  await page.route('**/birthday-preview?**', (route) =>
    route.fulfill({
      status: 400,
      contentType: 'application/problem+json',
      body: JSON.stringify({ type: 'about:blank', title: 'Bad Request', status: 400, detail: raw }),
    }),
  )
  await page.goto(`/people/${id}/edit`)
  await expect(page.getByTestId('birthday-preview')).toHaveText('That is not a date')
})

for (const by of ['a press', 'the keyboard'])
  test(`the list of years opens on the year it is on, by ${by}`, async ({ page }) => {
    await registerFreshUser(page)
    const id = await person(page, '周楠', { calendar: 'solar', year: 1960, month: 12, day: 15 })
    await page.goto(`/people/${id}/edit`)
    const choose = page.getByRole('button', { name: 'Choose a year' })
    if (by === 'a press') await choose.click()
    else await choose.press('Enter')
    const now = page.getByRole('menuitemradio', { name: '1960' })
    await expect(now).toBeFocused()
    await expect(now).toBeInViewport({ ratio: 1 })
    await page.keyboard.press('ArrowDown')
    await expect(page.getByRole('menuitemradio', { name: '1959' })).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page.getByTestId('birthday-preview')).toContainText('Dec 15, 1959')
  })

test('a year no birth can have stays typed, edged red, and says which it takes', async ({
  page,
}) => {
  await registerFreshUser(page)
  const id = await person(page, '周楠', { calendar: 'solar', year: 1988, month: 12, day: 15 })
  await page.goto(`/people/${id}/edit`)
  const year = page.getByRole('textbox', { name: 'Year' })
  const box = page.locator('[data-field]').filter({ has: year })
  const said = page.getByText('Enter a year from 1850 to 2200')
  const plain = await box.evaluate((el) => getComputedStyle(el).borderTopColor)

  // One ring, round the whole box and none on the input inside it.
  await year.focus()
  await expect(box).toHaveCSS('outline-style', 'solid')
  await expect(year).toHaveCSS('outline-style', 'none')

  await year.press('ControlOrMeta+a')
  await page.keyboard.type('1700')
  await expect(box).not.toHaveCSS('border-top-color', plain)
  await expect(said).toHaveCount(0)
  await page.keyboard.press('Tab')
  await expect(year).toHaveValue('1700')
  await expect(box).not.toHaveCSS('border-top-color', plain)
  await expect(said).toBeVisible()

  // Typed again, the words go; a year it takes is the calendar's.
  await year.press('ControlOrMeta+a')
  await page.keyboard.type('19')
  await expect(said).toHaveCount(0)
  await year.press('ControlOrMeta+a')
  await page.keyboard.type('1990')
  await expect(box).toHaveCSS('border-top-color', plain)
  await expect(page.getByTestId('birthday-preview')).toContainText('Dec 15, 1990')
})

for (const calendar of ['solar', 'lunar'] as const)
  test(`a ${calendar} year no birth can have is not saved past`, async ({ page }) => {
    await registerFreshUser(page)
    const id = await person(page, '周楠', { calendar, year: 1988, month: 10, day: 15 })
    const writes: string[] = []
    page.on('request', (r) => {
      if (r.method() !== 'GET' && r.url().includes('/people')) writes.push(r.url())
    })
    await page.goto(`/people/${id}/edit`)
    const year = page.getByRole('textbox', { name: 'Year' })
    const said = page.getByText('Enter a year from 1850 to 2200')
    const type = async (text: string) => {
      await year.press('ControlOrMeta+a')
      await page.keyboard.type(text)
    }
    const kept = async () => {
      await expect(said).toBeVisible()
      await expect(year).toBeFocused()
      await expect(page).toHaveURL(/\/edit$/)
      expect(writes).toEqual([])
    }

    // Straight from the box, by the button and by the form's keys, at either end.
    await type('1700')
    await page.getByRole('button', { name: /^Save/ }).click()
    await kept()
    await expect(year).toHaveValue('1700')
    await type('2201')
    await page.keyboard.press('ControlOrMeta+Enter')
    await kept()
    // From another field, the focus goes back to the year.
    await page.getByRole('textbox', { name: 'Given name' }).focus()
    await page.keyboard.press('ControlOrMeta+Enter')
    await kept()

    // Not known is an answer: it saves.
    await page.getByRole('checkbox', { name: 'Year not known' }).check()
    await expect(said).toHaveCount(0)
    await page.getByRole('button', { name: /^Save/ }).click()
    await expect(page).toHaveURL(new RegExp(`/people/${id}$`))
    const { birthday } = await (
      await page.request.get(`/api/v1/people/${id}`, { headers: WEB })
    ).json()
    expect(birthday).toMatchObject({ calendar, year: null, month: 10, day: 15 })
  })

test('a lunar birthday opens on its month, with its day marked', async ({ page }) => {
  await registerFreshUser(page)
  const id = await person(page, '外婆', { calendar: 'lunar', year: 1944, month: 12, day: 30 })
  await page.goto(`/people/${id}/edit`)
  const block = page.getByRole('region', { name: 'Birthday' })
  await expect(block.getByRole('button', { name: '十二月三十', exact: true })).toHaveAttribute(
    'aria-pressed',
    'true',
  )
  // February 1945, and still lunar 1944.
  await expect(block.getByRole('textbox', { name: 'Year' })).toHaveValue('1944')
})

test('with no year known, February has its 29th', async ({ page }) => {
  await registerFreshUser(page)
  await page.goto('/people/new')
  const block = page.getByRole('region', { name: 'Birthday' })
  await expect(block.getByRole('textbox', { name: 'Year' })).toHaveCount(0)
  await block.getByRole('button', { name: /^Month/ }).click()
  await page.getByRole('menuitemradio', { name: 'Feb' }).click()
  await block.locator('[data-cell$="-02-29"]').click()
  await expect(block).toContainText('Every year onFeb 29')
})

test("a person's notes are Markdown, through the same pipeline as task notes", async ({ page }) => {
  await registerFreshUser(page)
  const id = await person(page, '周楠')
  await page.request.patch(`/api/v1/people/${id}`, {
    headers: WEB,
    data: {
      note: [
        '一起做过毕设。喝不了酒，爱喝**冷萃**。',
        '',
        '### 怎么认识的',
        '',
        '- 2018 年同一个实验室',
        '- 聊到 `pg_trgm`',
      ].join('\n'),
    },
  })
  await page.goto(`/people/${id}`)
  const notes = page.getByRole('region', { name: 'Notes' })
  // Wait for the renderer: the fallback is the raw text, and asserting on it tests the wrong frame.
  await expect(notes.locator('[data-note-md]')).toBeVisible()
  await expect(notes.locator('strong')).toHaveText('冷萃')
  await expect(notes.locator('h3')).toHaveText('怎么认识的')
  await expect(notes.locator('li')).toHaveCount(2)
  await expect(notes.locator('code')).toHaveText('pg_trgm')
})

test('birthdays in the next 30 days are a filter, and the whole list goes by birthday too', async ({
  page,
}) => {
  await registerFreshUser(page)
  await person(page, '二十天后', { calendar: 'solar', year: 1990, ...monthDay(20) })
  await person(page, '三天后', { calendar: 'solar', year: 1990, ...monthDay(3) })
  await person(page, '两个月后', { calendar: 'solar', year: 1990, ...monthDay(60) })
  await person(page, '没生日的')
  await page.goto('/people')

  const rows = page.getByRole('main').locator('[data-person]')
  await expect(rows).toHaveCount(4)
  const soon = page.getByRole('main').getByRole('button', { name: /^Birthday in 30 days/ })
  await expect(soon).toHaveText('Birthday in 30 days2')
  await soon.click()
  await expect(rows).toHaveText([/三天后/, /二十天后/])
  await page.getByRole('main').getByRole('button', { name: 'Clear filters' }).click()
  await page.getByRole('main').getByRole('button', { name: 'Sort Name' }).click()
  await page.getByRole('menuitemradio', { name: 'Birthday' }).click()
  await expect(rows).toHaveText([/三天后/, /二十天后/, /两个月后/, /没生日的/])

  await page.goto('/people/birthdays')
  await expect(page).toHaveURL(/\/people\?birthday=soon$/)
  await expect(rows).toHaveCount(2)
})

test('a circle is a filter over the people, and the sidebar goes on with it', async ({ page }) => {
  await registerFreshUser(page)
  const res = await page.request.put('/api/v1/people/circles', {
    headers: WEB,
    data: { circles: [{ name: 'Family' }, { name: 'Work' }] },
  })
  expect(res.ok(), await res.text()).toBe(true)
  const { circles } = (await res.json()) as { circles: { id: string; name: string }[] }
  const family = circles.find((c) => c.name === 'Family')!.id
  await apiPost(page, '/people', { name: '妈妈', circleIds: [family] })
  await apiPost(page, '/people', { name: '同事老张' })
  await page.goto('/people')

  await page.getByRole('main').getByRole('button', { name: 'Circle', exact: true }).click()
  const choices = page.getByRole('option')
  await expect(choices).toHaveText([/Family\s*1/, /Work\s*0/])
  await choices.filter({ hasText: 'Family' }).click()
  await expect(page.getByRole('main').locator('[data-person]')).toHaveText([/妈妈/])
  const sidebar = page.getByRole('navigation', { name: 'People' })
  await expect(sidebar).toContainText('In Family')
  await expect(sidebar.locator('[data-person-row]')).toHaveText([/妈妈/])
  // A person opened from the narrowed list keeps it.
  await sidebar.getByRole('link', { name: /妈妈/ }).click()
  await expect(sidebar.locator('[data-person-row]')).toHaveText([/妈妈/])
  await sidebar.getByRole('link', { name: 'Show everyone' }).click()
  await expect(sidebar.locator('[data-person-row]')).toHaveCount(2)
})
