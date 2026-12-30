import { expect, test, type Page } from '@playwright/test'
import { makeProject, makeTask, registerFreshUser, sidewaysScroll } from './helpers'
import { dayOffset, dueAgo } from './days'

/**
 * The rows of the lists, measured rather than read. "The title is not truncated" is provable only
 * by measuring `scrollWidth` against `clientWidth` on a real long title at the narrowest panel
 * width.
 */

/** Every x of a set of cells, rounded to the pixel: sub-pixel layout noise is not a column break. */
async function xs(page: Page, selector: string): Promise<number[]> {
  const boxes = await page
    .locator(selector)
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().x)))
  expect(boxes.length, `cells matching ${selector}`).toBeGreaterThan(1)
  return boxes
}

// ------------------------------------------------------------------ the tree's columns

/**
 * In the tree only the name is indented: the stage, progress and due columns stay at one
 * x at every depth, so they read as columns down a deep tree, while the titles step in by one
 * indent per level.
 */
test('in the tree, depth indents the name and leaves the other columns alone', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await registerFreshUser(page)
  const pid = await makeProject(page, '深度')
  const a = await makeTask(page, pid, '第一层', { dueAt: dueAgo(2) })
  const b = await makeTask(page, pid, '第二层', { scheduledOn: dayOffset(3) }, a)
  await makeTask(page, pid, '第三层', { dueAt: dueAgo(9) }, b)
  await page.goto(`/projects/${pid}`)
  await expect(page.locator('[data-task-tree] li[data-depth]')).toHaveCount(3)

  // A leaf has no count, and in a narrow tree no place for one.
  for (const column of [
    '[data-row-stage]',
    '[data-row-progress]:not(:empty)',
    '[data-row-due-cell]',
  ]) {
    const at = await xs(page, `[data-task-tree] ${column}`)
    expect(new Set(at).size, `${column} x values: ${at.join(',')}`).toBe(1)
  }
  const title = (depth: number) =>
    page
      .locator(`[data-task-tree] li[data-depth="${depth}"] [data-row-title]`)
      .evaluate((el) => Math.round(el.getBoundingClientRect().x))
  const [one, two, three] = [await title(1), await title(2), await title(3)]
  expect(two - one, 'one indent per level').toBe(24)
  expect(three - two, 'one indent per level').toBe(24)
})

/**
 * Every row is one line, dated or not and at any depth: the date is in its own column, not on a
 * second line. The title sits on the mark's own centre line, which the height
 * alone does not say.
 */
test('a dated row, a bare row and a nested row are all one line, 36px', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await registerFreshUser(page)
  const pid = await makeProject(page, '两种行')
  await makeTask(page, pid, '过期两天的', { dueAt: dueAgo(2) })
  const bare = await makeTask(page, pid, '什么都没有的')
  await makeTask(page, pid, '深一层的', {}, bare)
  await page.goto(`/projects/${pid}`)
  const row = (title: string) =>
    page.locator('[data-task-tree] li[data-depth]').filter({ hasText: title })
  await expect(page.locator('[data-task-tree] li[data-depth]')).toHaveCount(3)
  const h = (title: string) =>
    row(title).evaluate((el) => Math.round(el.getBoundingClientRect().height))
  expect(await h('过期两天的')).toBe(36)
  expect(await h('什么都没有的')).toBe(36)
  expect(await h('深一层的')).toBe(36)
  // A leaf's mark is the row's 16, as on Today; a parent has its square there instead.
  expect(
    await row('深一层的')
      .getByRole('img', { name: 'To do' })
      .evaluate((el) => el.getBoundingClientRect().width),
  ).toBe(16)
  await expect(row('什么都没有的').locator('[data-progress-square]')).toHaveCount(1)

  const centres = (title: string) =>
    row(title).evaluate((el) => {
      const t = el.querySelector('[data-row-title]')!.getBoundingClientRect()
      const g = el.querySelector('[role="img"]')!.getBoundingClientRect()
      const top = el.getBoundingClientRect().top
      return { title: t.top + t.height / 2 - top, glyph: g.top + g.height / 2 - top }
    })
  for (const title of ['过期两天的', '什么都没有的', '深一层的']) {
    const c = await centres(title)
    expect(Math.abs(c.title - c.glyph), `${title}: ${JSON.stringify(c)}`).toBeLessThanOrEqual(0.5)
  }
})

/**
 * A task with both a deadline and a plan shows the deadline in the Due column -- the one that
 * bites -- flagged on red once missed. The plan is the detail's to say.
 */
test('a row with a plan and a deadline shows the deadline', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, '两种日期都有', { dueAt: dueAgo(3), scheduledOn: dayOffset(2) })
  await page.goto(`/projects/${pid}`)
  const due = page.locator('[data-task-tree] li[data-depth]').first().locator('[data-row-due]')
  await expect(due).toHaveAttribute('data-row-due', 'late')
  await expect(due.locator('svg')).toHaveCount(1)
  // Said, not only coloured: a screen reader hears what kind of date this is.
  await expect(due).toContainText('Due')
})

/**
 * A real, long title: 575px of text at 15px. A placeholder string would prove nothing, because the
 * bug is truncation and a short title fits every layout.
 */
const LONG_TITLE = '把邮件服务的 Connection timeout 查清楚，顺手给 SMTP 那边加上指数退避重试和告警'

/** The first tree row: how wide its title cell is, its lines, whether any is cut, and its height. */
const firstRow = (page: Page) =>
  page
    .locator('[data-task-tree] li[data-depth]')
    .first()
    .evaluate((li) => {
      const cell = li.querySelector('[data-row-cell]') as HTMLElement
      const title = li.querySelector('[data-row-title]') as HTMLElement
      // The title wraps, so its own width is the row's; what it needs on one line, a copy says.
      const probe = document.createElement('span')
      probe.className = title.className.replace('line-clamp-2', '')
      probe.style.cssText = 'position:absolute;visibility:hidden;white-space:nowrap'
      probe.textContent = title.textContent
      document.body.append(probe)
      const needs = Math.round(probe.getBoundingClientRect().width)
      probe.remove()
      return {
        cell: Math.round(cell.clientWidth),
        // Two lines at most, and none of it cut off.
        lines: Math.round(title.clientHeight / parseFloat(getComputedStyle(title).lineHeight)),
        cut: title.scrollHeight > title.clientHeight + 1,
        needs,
        h: Math.round(li.getBoundingClientRect().height),
        list: Math.round(document.querySelector('[data-task-tree]')!.getBoundingClientRect().width),
      }
    })

/** A project with the long title, a deadline on one row and a plan on another. */
async function mixedProject(page: Page, name: string): Promise<string> {
  const pid = await makeProject(page, name)
  await makeTask(page, pid, LONG_TITLE, { dueAt: dueAgo(2) })
  const mid = await makeTask(page, pid, '这一条什么日期都没有，标题也不算短')
  await makeTask(page, pid, '一条子任务，也没有日期', {}, mid)
  await makeTask(page, pid, '只有这一条有排期', { scheduledOn: dayOffset(3) })
  return pid
}

/**
 * A real long title is whole within two lines: in a wide window, whether a task is open over the
 * list or not, and in a narrow one, where the other columns fold before the title gives way. A
 * guard that only checked the easy one would pass on a layout that fails the other.
 */
test('a real long title is whole in two lines, in a wide window and a narrow one', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await registerFreshUser(page)
  const pid = await mixedProject(page, '长标题')
  await page.goto(`/projects/${pid}`)
  await expect(page.locator('[data-task-tree] li[data-depth]')).toHaveCount(4)
  // The other columns are really there, or this measures a list with no furniture in it.
  await expect(page.locator('[data-task-tree] [data-row-due]')).toHaveCount(1)

  const closed = await firstRow(page)
  expect(closed.needs, 'the title really is a long one').toBeGreaterThan(500)
  expect(closed.cut, 'the whole title shows').toBe(false)
  // Beside four columns and the row's buttons the title still has the largest share.
  expect(
    closed.cell / closed.list,
    `title cell ${closed.cell}px of ${closed.list}px`,
  ).toBeGreaterThan(0.35)

  // The pane opens over the list: no title is cut any differently for it.
  await page.locator('[data-task-tree] [data-row-title]').nth(1).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  expect(await firstRow(page)).toEqual(closed)
  await page.keyboard.press('Escape')

  // A narrower window: the columns fold by the tree's own width, so the title gives up less than
  // the list does.
  await page.setViewportSize({ width: 1024, height: 1000 })
  await expect(page.locator('[data-task-tree] [data-row-stage]').first()).toBeHidden()
  const narrow = await firstRow(page)
  expect(narrow.list, `list at 1024: ${narrow.list}px`).toBeLessThan(800)
  expect(closed.cell - narrow.cell, 'the title gives up less than the list').toBeLessThan(
    closed.list - narrow.list,
  )
  expect(
    narrow.cell / narrow.list,
    `title cell ${narrow.cell}px of ${narrow.list}px`,
  ).toBeGreaterThan(0.35)
  expect(narrow.lines, 'two lines at most').toBeLessThanOrEqual(2)
  expect(narrow.cut, 'the whole title shows').toBe(false)
})

/**
 * The tree's second line carries no breadcrumb (the project is known and the hierarchy is in the
 * indentation), while Today's carries one.
 */
test('the tree has no breadcrumb; Today says where in its path column', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '面包屑')
  const parent = await makeTask(page, pid, '父任务')
  await makeTask(page, pid, '子任务', { dueAt: dueAgo(2) }, parent)
  await page.goto(`/projects/${pid}`)
  const child = page.locator('[data-task-tree] li[data-depth="2"]')
  await expect(child.locator('[data-row-crumb]')).toHaveCount(0)
  await expect(child).not.toContainText('面包屑')

  // Today says where, in its own column: the project's square and the task it is under.
  await page.goto('/today')
  const path = page.getByRole('region', { name: 'Late', exact: true }).locator('[data-row-path]')
  await expect(path).toHaveText(/父任务$/)
})

// ---------------------------------------------------------------------------- the project square

test('a finished task’s search result wears its project', async ({ page }) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, '归档测试')
  await makeTask(page, pid, '做完的事', { status: 'done' })
  await makeTask(page, pid, '另一件做完的事', { status: 'done' })
  await page.goto('/today')
  await page.locator('#today-heading').waitFor()

  await page.keyboard.press('Control+k')
  await page.getByRole('combobox', { name: 'Search' }).fill('做完的事')
  await expect(page.locator('[data-search-result]')).toHaveCount(2)
  // A result wears its project's square beside where it sits, not a rail.
  const squares = page.locator('[data-search-result] [data-project-square]')
  await expect(squares).toHaveCount(2)
  await expect(squares.first()).toHaveAttribute('data-project-square', pid)
})

// ---------------------------------------------------------------------------- the status marker

test('the status marker is the row’s heaviest mark, and only in progress has a hue', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, '在做', { status: 'in_progress' })
  await makeTask(page, pid, '待办的', { status: 'todo', scheduledOn: dayOffset(0) })
  await makeTask(page, pid, '整理中', { status: 'backlog', scheduledOn: dayOffset(0) })
  await page.goto('/today')

  const mark = (name: string) => page.getByRole('img', { name })
  // 16 in Today's first column, which is 16 wide; 20 elsewhere, below.
  for (const name of ['In progress', 'To do', 'Backlog'])
    expect(await mark(name).evaluate((el) => el.getBoundingClientRect().width)).toBe(16)

  // What is being worked on is green, the rest muted. The shapes carry the meaning:
  // the colour is said twice, never alone.
  const colourOf = (l: ReturnType<typeof mark>) => l.evaluate((el) => getComputedStyle(el).color)
  const token = (name: string) =>
    page.evaluate((n) => {
      const probe = document.createElement('span')
      probe.style.color = `var(--color-${n})`
      document.body.append(probe)
      const colour = getComputedStyle(probe).color
      probe.remove()
      return colour
    }, name)
  const muted = await token('muted')
  expect(await colourOf(mark('To do'))).toBe(muted)
  expect(await colourOf(mark('Backlog'))).toBe(muted)
  expect(await colourOf(mark('In progress'))).toBe(await token('go'))

  // A finished one is muted, as the backlog, and told by its filled shape, on the board.
  await makeTask(page, pid, '收工', { status: 'done' })
  await page.goto(`/projects/${pid}`)
  await page.getByRole('listitem').first().waitFor()
  await page.getByRole('tab', { name: 'Board' }).click()
  await expect(page.getByRole('main').getByText('收工')).toBeVisible()
  expect(await colourOf(page.getByRole('main').getByRole('img', { name: 'Done' }))).toBe(muted)
})

// ------------------------------------------------------------- the two date semantics, by shape

test('the Due column says how near: amber this week, red once missed, grey further off', async ({
  page,
}) => {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, '明天截止的', {
    dueAt: new Date(`${dayOffset(1)}T12:00:00`).toISOString(),
  })
  await makeTask(page, pid, '过了的', { dueAt: dueAgo(2) })
  await makeTask(page, pid, '还远的', {
    dueAt: new Date(`${dayOffset(20)}T12:00:00`).toISOString(),
  })
  await makeTask(page, pid, '只有计划的', { scheduledOn: dayOffset(2) })
  await page.goto(`/projects/${pid}`)
  const due = (title: string) =>
    page
      .locator('[data-task-tree] li[data-depth]')
      .filter({ hasText: title })
      .locator('[data-row-due]')

  await expect(due('明天截止的')).toHaveAttribute('data-row-due', 'soon')
  await expect(due('明天截止的')).toContainText('Tomorrow')
  await expect(due('过了的')).toHaveAttribute('data-row-due', 'late')
  await expect(due('还远的')).toHaveAttribute('data-row-due', 'quiet')
  // The flag is the channel that survives a grey screenshot and a colourblind reader: a near or
  // missed deadline carries one, a distant one is words alone.
  await expect(due('明天截止的').locator('svg')).toHaveCount(1)
  await expect(due('过了的').locator('svg')).toHaveCount(1)
  await expect(due('还远的').locator('svg')).toHaveCount(0)
  // ...and the near and the missed are two colour families.
  const colour = (title: string) => due(title).evaluate((el) => getComputedStyle(el).color)
  expect(await colour('明天截止的')).not.toBe(await colour('过了的'))
  // A plan is not a deadline: the column says nothing for it.
  await expect(due('只有计划的')).toHaveCount(0)
})

// ------------------------------------------------------------------- the phone, deep in a tree

/**
 * The due column must not take the title's width. At 375 the tree is the name and the due day; a
 * deep row has what is left after the indent, the fold and the mark. The claim is that at the same
 * depth a dated row's title is exactly as wide as a bare one's -- the date costs the title nothing
 * -- and that this width is most of the row, not a sliver.
 */
test.describe('the tree on a phone', () => {
  test.use({ viewport: { width: 375, height: 820 } })

  test('a deep row keeps its title, dated or not, and nothing scrolls sideways', async ({
    page,
  }) => {
    await registerFreshUser(page)
    const pid = await makeProject(page, '深树')
    const a = await makeTask(page, pid, '顶层')
    const b = await makeTask(page, pid, '第二层', {}, a)
    await makeTask(
      page,
      pid,
      '第三层上的一条很长的任务标题',
      { dueAt: dueAgo(2), scheduledOn: dayOffset(1) },
      b,
    )
    await makeTask(page, pid, '第三层上的一条很长的别的标题', {}, b)

    await page.goto(`/projects/${pid}`)
    // A phone's tree: a row a task, its tags on a second line.
    const row = (title: string) => page.locator('[data-phone-tree-row]').filter({ hasText: title })
    await expect(row('第三层上的一条很长的任务标题')).toBeVisible()
    const titleWidth = (title: string) =>
      row(title)
        .locator('[data-row-title]')
        .evaluate((el) => Math.round(el.clientWidth))
    const dated = await titleWidth('第三层上的一条很长的任务标题')
    expect(dated, 'the due column takes nothing from the title').toBe(
      await titleWidth('第三层上的一条很长的别的标题'),
    )
    // Three levels in, past the indent and the mark; the date is on the line under it.
    expect(dated).toBeGreaterThan(100)
    // The date is still shown: the title did not get its width by losing it.
    await expect(row('第三层上的一条很长的任务标题').locator('[data-row-due]')).toBeVisible()
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
  })
})

// ------------------------------------------------------------------------- motion, on request

/**
 * The app has exactly one animation: the 120ms echo of a status change the reader made. A reader
 * who asks for no motion gets none.
 *
 * Both directions, because "0s under reduce" also holds for an app with no animation at all.
 */
test.describe('motion', () => {
  const duration = (page: Page) =>
    page
      .locator('[data-task-tree] svg [data-part="check"]')
      .first()
      .evaluate((el) => getComputedStyle(el).transitionDuration)

  test.describe('asked for', () => {
    test.use({ reducedMotion: 'no-preference' })
    test('the status mark animates', async ({ page }) => {
      await registerFreshUser(page)
      const pid = await makeProject(page, 'P')
      await makeTask(page, pid, '会动的')
      await page.goto(`/projects/${pid}`)
      await page.getByRole('button', { name: 'Task: 会动的', exact: true }).waitFor()
      expect(await duration(page)).toBe('0.12s')
    })
  })

  test.describe('declined', () => {
    test.use({ reducedMotion: 'reduce' })
    test('the status mark does not', async ({ page }) => {
      await registerFreshUser(page)
      const pid = await makeProject(page, 'P')
      await makeTask(page, pid, '不动的')
      await page.goto(`/projects/${pid}`)
      await page.getByRole('button', { name: 'Task: 不动的', exact: true }).waitFor()
      expect(await duration(page)).toBe('0s')
    })
  })
})

test('beside its status, not on it, a press opens the task as the rest of the row does', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1366, height: 900 })
  await registerFreshUser(page)
  const pid = await makeProject(page, 'Atlas')
  await makeTask(page, pid, 'Book the room')
  await page.goto(`/projects/${pid}`)
  const cell = page.locator('[data-task-tree] [data-row-status]')
  const [all, chip] = await Promise.all([
    cell.boundingBox(),
    cell.getByRole('button').boundingBox(),
  ])
  const beside = chip!.x + chip!.width + 4
  expect(beside).toBeLessThan(all!.x + all!.width)
  await page.mouse.click(beside, chip!.y + chip!.height / 2)
  await expect(page.locator('[data-detail-title]')).toHaveValue('Book the room')
  await expect(page.getByRole('menu')).toHaveCount(0)
})
