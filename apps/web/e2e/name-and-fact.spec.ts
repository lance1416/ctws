import { expect, test, type Page } from '@playwright/test'
import {
  accountZone,
  apiPost,
  dayInZone,
  makeProject,
  makeTask,
  registerFreshUser,
  WEB,
} from './helpers'

/**
 * A row's name and the fact beside it: a long fact gives way to the name, and what is cut says so
 * with "…" and has the whole of it in its title.
 */

const LONG_FACT = 'University of Cambridge Department of Applied Mathematics'
const LONG = {
  person: ['Professor Aleksandra', 'Konstantinopoulou-Whitfield de Vasconcelos'],
  thing: 'Data sharing agreement for the 2019 cohort, second draft with all of the changes',
}
const SHORT: typeof LONG = { person: ['Rui', 'Sá'], thing: 'Cohort plan' }

/** One of each kind with a long fact, on a project and linked to it, and where each is listed. */
async function world(page: Page, names: typeof LONG) {
  await registerFreshUser(page)
  const project = await makeProject(page, 'Cohort study')
  const other = await makeProject(page, LONG_FACT)
  const { id: firm } = await apiPost(page, '/organisations', { name: LONG_FACT, type: 'School' })
  const person = async (projectIds: string[]) => {
    const { id } = await apiPost(page, '/people', {
      givenName: names.person[0]!,
      familyName: names.person[1]!,
      org: LONG_FACT,
      projectIds,
    })
    const roles = await page.request.put(`/api/v1/people/${id}/roles`, {
      headers: WEB,
      data: { roles: [{ organisationId: firm, title: `Head of the ${LONG_FACT}` }] },
    })
    expect(roles.ok(), await roles.text()).toBe(true)
    return id
  }
  const own = await person([project])
  const linked = await person([])
  const reading = async (projectId: string | null) => {
    const { id } = await apiPost(page, '/reading', { kind: 'book', title: names.thing })
    const res = await page.request.patch(`/api/v1/reading/${id}`, {
      headers: WEB,
      data: { projectId, author: LONG_FACT },
    })
    expect(res.ok(), await res.text()).toBe(true)
    return id
  }
  await reading(project)
  const book = await reading(null)
  const { id: school } = await apiPost(page, '/organisations', {
    name: names.thing,
    type: LONG_FACT.slice(0, 40),
  })
  const task = await makeTask(page, other, names.thing)
  const zone = await accountZone(page)
  const held = await apiPost<{ meetingId: string; recurrenceId: string }>(page, '/meetings', {
    title: names.thing,
    startsLocal: `${dayInZone(zone)}T10:00`,
    timeZone: zone,
    durationMinutes: 30,
    attendeeIds: [own],
  })
  for (const from of [
    { type: 'project', id: project },
    { type: 'organisation', id: firm },
  ])
    for (const to of [
      { type: 'person', id: linked },
      { type: 'reading', id: book },
      { type: 'organisation', id: school },
      { type: 'meeting', id: held.meetingId },
      { type: 'task', id: task },
    ])
      await apiPost(page, '/relations', { from, to })
  return { project, firm, own, task, meeting: `${held.meetingId}@${held.recurrenceId}` }
}

/** The rows with one of these names, and in them any name with little room or words cut badly. */
const rowsOf = (page: Page, scope: string, names: string[]) =>
  page.evaluate(
    ({ scope, names }) => {
      const shown = (el: Element) => el.getClientRects().length > 0
      const root = [...document.querySelectorAll(scope)].filter(shown).at(-1)!
      const faults: string[] = []
      const seen = new Set<Element>()
      /** Kept for a screen reader and not drawn, at this width or at all (`sr-only`). */
      const onlyHeard = (el: Element | null): boolean =>
        !!el && (getComputedStyle(el).clipPath === 'inset(50%)' || onlyHeard(el.parentElement))
      const textIn = (el: Element) => {
        const walk = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
        const all: Text[] = []
        while (walk.nextNode()) all.push(walk.currentNode as Text)
        return all.filter((t) => shown(t.parentElement!) && !onlyHeard(t.parentElement!))
      }
      for (const text of textIn(root)) {
        const name = text.parentElement!
        const row = name.closest('li')
        if (!names.includes(text.data) || !row || seen.has(row)) continue
        if (row.closest('[aria-label="Timeline"]')) continue
        seen.add(row)
        for (const t of textIn(row)) {
          const own = t.parentElement!
          const range = document.createRange()
          range.selectNodeContents(t)
          const drawn = range.getBoundingClientRect()
          let clip: Element = own
          while (clip !== row && getComputedStyle(clip).overflowX === 'visible')
            clip = clip.parentElement!
          if (drawn.right <= clip.getBoundingClientRect().right + 1) continue
          const how = getComputedStyle(clip)
          if (clip !== own || how.textOverflow !== 'ellipsis' || how.display.includes('flex'))
            faults.push(`cut with no "…": ${t.data}`)
          else if (own.closest('[title]')?.getAttribute('title') !== t.data)
            faults.push(`cut with no title: ${t.data}`)
          if (own === name && name.clientWidth / row.clientWidth < 0.42)
            faults.push(`the name has ${name.clientWidth} of ${row.clientWidth}: ${row.innerText}`)
        }
      }
      return { rows: seen.size, faults }
    },
    { scope, names },
  )

for (const [length, names] of [
  ['long', LONG],
  ['short', SHORT],
] as const)
  test(`a ${length} name beside a long fact keeps its room in every list`, async ({ page }) => {
    test.slow()
    await page.setViewportSize({ width: 1600, height: 1000 })
    const at = await world(page, names)
    const all = [names.person.join(' '), names.thing]
    const beside = (scope: string, rows: number, where: string) =>
      expect
        .soft(async () => {
          const { rows: found, faults } = await rowsOf(page, scope, all)
          expect(faults, where).toEqual([])
          expect(found, where).toBeGreaterThanOrEqual(rows)
        })
        .toPass({ timeout: 4000 })
    const main = page.getByRole('main')
    await page.goto(`/projects/${at.project}`)
    await expect(main.getByText(all[0]!).first()).toBeVisible()
    for (const width of [1600, 1440, 1280, 1100]) {
      await page.setViewportSize({ width, height: 1000 })
      await beside('main', 6, `the project at ${width}`)
    }
    await page.goto(`/projects/${at.project}?inspect=task:${at.task}`)
    await expect(page.getByLabel('Inspector')).toContainText(names.thing)
    for (const width of [1600, 1440, 1280]) {
      await page.setViewportSize({ width, height: 1000 })
      await beside('main', 6, `the project with a panel at ${width}`)
    }
    for (const [thing, rows] of [
      [`project:${at.project}`, 5],
      [`organisation:${at.firm}`, 2],
      [`meeting:${at.meeting}`, 1],
    ] as const)
      for (const width of [1440, 390]) {
        await page.setViewportSize({ width, height: 1000 })
        await page.goto(`/people?inspect=${thing}`)
        await expect(page.getByLabel('Inspector').getByText(all[0]!).first()).toBeVisible()
        await beside('[aria-label="Inspector"]', rows, `${thing} at ${width}`)
      }

    // And where one is picked, and in search.
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(`/projects/${at.project}`)
    await main
      .getByRole('region', { name: 'Organisations', exact: true })
      .getByRole('button')
      .first()
      .click()
    const found = page.locator('[data-search-result]')
    await expect(found.getByText(names.thing).first()).toBeVisible()
    await beside('[role="listbox"]', 1, 'the picker')
    for (const width of [1440, 390]) {
      await page.setViewportSize({ width, height: 1000 })
      await page.goto(`/people/${at.own}`)
      await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
      await page.keyboard.press('ControlOrMeta+k')
      await expect(page.getByRole('dialog').getByRole('combobox')).toBeFocused()
      await page.getByRole('dialog').getByRole('combobox').fill('Cambridge')
      await expect(found.first()).toBeVisible()
      await beside('[role="listbox"]', 1, `search at ${width}`)
    }
  })
