import { expect, type Page } from '@playwright/test'
import {
  makeProject,
  makeTask,
  openProject,
  registerFreshUser,
  sidewaysScroll,
  navLink,
  editorText,
  gate,
  apiPost,
  openRow,
  taskNotes,
  serverTask,
  test,
} from './helpers'

/**
 * Markdown notes: what renders, what is refused, and what is not downloaded.
 *
 * These run against the real container. The bundle split is a claim about requests, and a request
 * only has a content-hashed chunk name to be recognised by once Vite has built it. The sanitiser is
 * a claim about what a real browser's parser does with the markup; the unit tests beside the
 * markdown renderer settle the schema, these settle the page.
 */

/** Registers, logs a message that says `body`, and opens its thread, which draws it to be read. */
async function seedRead(page: Page, body: string) {
  await registerFreshUser(page)
  const mira = await apiPost<{ id: string }>(page, '/people', { name: 'Mira' })
  const { threadId } = await apiPost<{ threadId: string }>(page, '/communication', {
    direction: 'received',
    channel: 'email',
    subject: '读一下',
    body,
    parties: [{ type: 'person', id: mira.id, role: 'from' }],
  })
  await page.goto(`/communication/threads/${threadId}`)
  await expect(page.getByRole('heading', { level: 1, name: '读一下' })).toBeVisible()
}

/** Registers, makes someone with a note, and opens their page, whose notes are the editor. */
async function seedWritten(page: Page, note: string) {
  await registerFreshUser(page)
  const person = await apiPost<{ id: string }>(page, '/people', { name: '读一下', note })
  await page.goto(`/people/${person.id}`)
  await expect(page.getByRole('heading', { level: 1, name: '读一下' })).toBeVisible()
}

const notesBlock = (page: Page) => page.locator('[data-note-md]')
const notesEditor = (page: Page) => page.getByRole('textbox', { name: 'Notes', exact: true })

/** Where Markdown is drawn: to be read, and in the editor. What is refused holds in both. */
const VIEWS = [
  { where: 'read', seed: seedRead, block: notesBlock },
  { where: 'in the editor', seed: seedWritten, block: notesEditor },
] as const

/** Registers, makes a project with one noted task, and opens that task, its notes ready to write in. */
async function seedTaskNotes(page: Page, notes: string) {
  await registerFreshUser(page)
  const pid = await makeProject(page, 'P')
  await makeTask(page, pid, '读一下', { notes })
  await page.goto(`/projects/${pid}`)
  await openRow(page, '读一下')
  await taskNotes(page)
  return pid
}

// ------------------------------------------------------------------------------ what renders

test('a note renders GFM: a table, a task list and strikethrough', async ({ page }) => {
  await seedRead(
    page,
    [
      '| 项 | 值 |',
      '| --- | --- |',
      '| 预算 | 3 |',
      '',
      '- [x] 做完了',
      '- [ ] 还没有',
      '',
      '~~作废~~',
    ].join('\n'),
  )
  const notes = notesBlock(page)
  await expect(notes.locator('table')).toBeVisible()
  await expect(notes.locator('th', { hasText: '项' })).toBeVisible()
  await expect(notes.locator('del')).toHaveText('作废')
  // The task-list mark is an image with a name, not a disabled checkbox: reading mode stays free of
  // controls whatever a note contains (see `pane.spec.ts`), and that invariant must not become
  // conditional on the note's text.
  await expect(notes.getByRole('img', { name: 'Checked' })).toBeVisible()
  await expect(notes.getByRole('img', { name: 'Empty' })).toBeVisible()
  await expect(notes.locator('input')).toHaveCount(0)
})

test('inline code and a code fence are set in the mono stack, with ligatures off', async ({
  page,
}) => {
  await seedRead(page, '跑 `a != b` 看看\n\n```sh\necho $HOME\n```')
  const mono = await notesBlock(page)
    .locator('pre code')
    .evaluate((el) => {
      const s = getComputedStyle(el)
      return { family: s.fontFamily, ligatures: s.fontVariantLigatures }
    })
  // The `--font-mono` token is Ant Design 5's `fontFamilyCode` verbatim; its head entry is what a
  // built stylesheet must still name.
  expect(mono.family).toContain('SFMono-Regular')
  // A coding ligature redraws `!=` as a single glyph, and a note quotes shell commands.
  expect(mono.ligatures).toBe('none')
})

test('a note renders maths through KaTeX', async ({ page }) => {
  await seedRead(page, '圆的面积是 $\\pi r^2$ ，推导：\n\n$$\nA = \\int_0^r 2\\pi t\\,dt\n$$')
  // `.katex` only exists once KaTeX has arrived and run: the assertion is on typeset output, not on
  // the source having been recognised.
  await expect(notesBlock(page).locator('.katex').first()).toBeVisible()
  await expect(notesBlock(page).locator('.katex-display')).toBeVisible()
  /**
   * The visible maths is not the characters the author typed. Asserted on `.katex-html`, the part
   * KaTeX draws, not on the block's whole text: KaTeX also emits MathML with an `<annotation>`
   * carrying the original TeX, which is what a screen reader and a copy get.
   */
  const drawn = await notesBlock(page).locator('.katex-html').first().innerText()
  expect(drawn).not.toContain('\\')
  expect(drawn).toContain('\u03c0')
  // The accessible copy of the source is there, which is the half not to 'fix' by deleting it.
  await expect(notesBlock(page).locator('.katex annotation').first()).toContainText('\\pi r^2')
})

for (const { where, seed, block } of VIEWS)
  test(`a mermaid fence renders a diagram, ${where}`, async ({ page }) => {
    await seed(page, '流程：\n\n```mermaid\ngraph TD;\n  收到需求 --> 排期;\n  排期 --> 开工;\n```')
    const diagram = block(page).locator('[data-note-diagram="ready"]')
    await expect(diagram).toBeVisible()
    await expect(diagram.locator('svg')).toBeVisible()
    // A diagram, not a picture of a fence: the node labels are in the svg's own text.
    await expect(diagram.locator('svg')).toContainText('排期')
    // It cannot widen the pane it is in.
    const overflow = await diagram.evaluate((el) => el.scrollWidth - el.clientWidth)
    expect(overflow).toBeLessThanOrEqual(0)
  })

test('a node with a click is drawn whole, in its place, and goes nowhere', async ({ page }) => {
  await seedRead(
    page,
    '```mermaid\nflowchart LR\n  X[click me] --> Y[next]\n  Z[script] --> Y\n  click X "https://example.com" "tip"\n  click Z "javascript:window.__xss=4"\n```',
  )
  const svg = notesBlock(page).locator('[data-note-diagram="ready"] svg')
  await expect(svg).toContainText('click me')
  // The link is not kept, so it neither opens nor runs anything.
  await expect(svg.locator('a')).toHaveCount(0)
  const box = (await svg.boundingBox())!
  for (const name of ['click me', 'script', 'next']) {
    const node = svg.locator('g.node', { hasText: name })
    const at = (await node.boundingBox())!
    expect(at.x, name).toBeGreaterThanOrEqual(box.x - 1)
    expect(at.y, name).toBeGreaterThanOrEqual(box.y - 1)
    expect(at.x + at.width, name).toBeLessThanOrEqual(box.x + box.width + 1)
    expect(at.y + at.height, name).toBeLessThanOrEqual(box.y + box.height + 1)
  }
  const url = page.url()
  // A press in it is one in the text it is part of: it opens to be written in.
  const text = page.getByRole('textbox', { name: 'What was said', exact: true })
  for (const name of ['script', 'click me']) {
    await svg.locator('g.node', { hasText: name }).click()
    await expect(text).toBeFocused()
    await page.keyboard.press('Escape')
    await expect(text).toHaveCount(0)
  }
  expect(page.url()).toBe(url)
  expect(page.context().pages()).toHaveLength(1)
  expect(await page.evaluate(() => (window as { __xss?: number }).__xss)).toBeUndefined()
})

for (const { where, seed, block } of VIEWS)
  test(`a fence written \`\`\`Mermaid renders a diagram too, ${where}`, async ({ page }) => {
    await seed(page, '```Mermaid\ngraph TD;\n  收到需求 --> 排期;\n```')
    const diagram = block(page).locator('[data-note-diagram="ready"]')
    await expect(diagram.locator('svg')).toContainText('排期')
  })

for (const { where, seed, block } of VIEWS)
  test(`a diagram follows the theme picked in the menu, not only the system one, ${where}`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await seed(page, '```mermaid\ngraph TD;\n  收到需求 --> 排期;\n```')
    const box = block(page).locator('[data-note-diagram="ready"] svg .node rect').first()
    const fill = () => box.evaluate((el) => getComputedStyle(el).fill)
    await expect(box).toBeVisible()
    const light = await fill()

    await page.getByRole('button', { name: 'Switch to dark' }).click()
    await expect.poll(fill).not.toBe(light)
  })

// ------------------------------------------------------------------- a diagram in the editor

const FLOW = '```mermaid\ngraph TD;\n  A[Ask] --> B[Plan];\n  B --> C[Start];\n```'

test('a press on a diagram shows its source, and it is drawn again in its place', async ({
  page,
}) => {
  await seedWritten(page, `Before.\n\n${FLOW}\n\nAfter.`)
  const editor = notesEditor(page)
  const ready = editor.locator('[data-note-diagram="ready"]')
  await expect(ready.locator('svg')).toContainText('Plan')
  // Its source is not beside it.
  await expect(editor).not.toContainText('graph TD')
  const after = editor.locator('.cm-line', { hasText: 'After.' })
  const drawnAt = (await after.boundingBox())!.y

  await ready.locator('svg').click()
  await expect(ready).toHaveCount(0)
  await expect(editor.locator('.cm-line', { hasText: 'graph TD' })).toBeVisible()
  // The cursor is in it: what is typed goes there.
  await page.keyboard.type('%% first')
  await page.keyboard.press('Enter')
  await expect(editor.locator('.cm-line', { hasText: '%% first' })).toBeVisible()
  await expect(async () => {
    await page.keyboard.press('ControlOrMeta+z')
    await expect(editor.locator('.cm-line', { hasText: '%% first' })).toHaveCount(0, {
      timeout: 200,
    })
  }).toPass()

  // Left for another line, it is there the moment its source goes: never a frame of another height.
  await editor.evaluate((el) => {
    const seen: string[] = []
    ;(window as unknown as { seen: string[] }).seen = seen
    const look = () => {
      const box = el.querySelector<HTMLElement>('[data-note-diagram]')
      if (box) seen.push(`${box.dataset.noteDiagram} ${Math.round(box.offsetHeight)}`)
      if (seen.length < 20) requestAnimationFrame(look)
    }
    requestAnimationFrame(look)
  })
  await after.click()
  await expect(ready.locator('svg')).toBeVisible()
  const seen = () => page.evaluate(() => (window as unknown as { seen: string[] }).seen)
  await expect.poll(async () => (await seen()).length).toBe(20)
  const height = await ready.evaluate((el) => Math.round((el as HTMLElement).offsetHeight))
  expect([...new Set(await seen())]).toEqual([`ready ${height}`])
  expect(Math.abs((await after.boundingBox())!.y - drawnAt)).toBeLessThanOrEqual(1)
})

test('a page opens at its top, its notes’ editor there before what is over them', async ({
  page,
}) => {
  await registerFreshUser(page)
  const note = Array.from({ length: 60 }, (_, i) => `Line ${i + 1}`).join('\n\n')
  const person = await apiPost<{ id: string }>(page, '/people', { name: '读一下', note })
  // The head has not been read, so the notes under it wait, not shown, as their editor comes.
  const head = gate()
  await page.route(`**/api/v1/people/${person.id}/touch`, async (route) => {
    await head.wait
    await route.continue()
  })
  await page.goto(`/people/${person.id}`)
  const lines = page.locator('.cm-line')
  await expect(lines.first()).toBeAttached()
  await expect(lines.first()).toBeHidden()
  head.open()
  await expect(lines.first()).toBeVisible()
  // For as long as the editor holds a place it has taken over.
  await page.waitForTimeout(700)
  await expect(page.getByRole('heading', { level: 1, name: '读一下' })).toBeInViewport()
  expect(await page.getByRole('main').evaluate((el) => el.scrollTop)).toBe(0)
})

test('the arrows go into a diagram, as into a table', async ({ page }) => {
  await seedWritten(page, `Before.\n\n${FLOW}\n\nAfter.`)
  const editor = notesEditor(page)
  await expect(editor.locator('[data-note-diagram="ready"]')).toBeVisible()
  await editor.locator('.cm-line', { hasText: 'Before.' }).click()
  await page.keyboard.press('ArrowDown')
  await page.keyboard.press('ArrowDown')
  await expect(editor.locator('.cm-line', { hasText: 'graph TD' })).toBeVisible()
})

test('a diagram with a fault leaves its source, and says so quietly', async ({ page }) => {
  await seedWritten(page, '```mermaid\ngraph TD;\n  A[Ask --> B;\n```\n\nAfter.')
  const box = notesEditor(page).locator('[data-note-diagram="failed"]')
  await expect(box).toContainText('A[Ask --> B;')
  await expect(
    box.getByText('Couldn’t draw the diagram: there is a mistake in its text', { exact: true }),
  ).toBeVisible()
  await expect(box.locator('svg')).toHaveCount(0)
  // Nothing of mermaid's own is left on the page, its drawing of a fault among it.
  await expect(page.locator('body > [id*="ctws-diagram"]')).toHaveCount(0)
  await box.click()
  await expect(notesEditor(page).locator('.cm-line', { hasText: 'A[Ask' })).toBeVisible()
})

for (const { where, seed, block } of VIEWS)
  test(`a diagram too wide to read is moved sideways in its own box, ${where}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    const steps = 'ABCDEFGH'.split('').map((id) => `${id}[Step ${id}]`)
    await seed(page, `Before.\n\n\`\`\`mermaid\ngraph LR;\n  ${steps.join(' --> ')};\n\`\`\``)
    const box = block(page).getByRole('group', { name: 'Diagram' })
    await expect(box.locator('svg')).toBeVisible()
    // Its words are 14px as it was drawn, and no smaller than 12 here.
    const word = box.locator('text', { hasText: 'Step A' }).first()
    const scale = await word.evaluate((el) => (el as SVGTextElement).getScreenCTM()!.a)
    expect(scale * 14).toBeGreaterThanOrEqual(11.9)
    await expect(word).toBeInViewport()
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })

    const along = () => box.evaluate((el) => el.scrollLeft)
    expect(await along()).toBe(0)
    if (where !== 'read') await block(page).getByText('Before.').click()
    await expect(async () => {
      if (!(await box.evaluate((el) => el === document.activeElement)))
        await page.keyboard.press('Tab')
      await expect(box).toBeFocused({ timeout: 100 })
    }).toPass()
    await page.keyboard.press('ArrowRight')
    await expect.poll(along).toBeGreaterThan(0)
    // Its keys are its own: the source stays closed.
    await expect(box).toBeVisible()
  })

test('a node with a click goes nowhere from the editor either', async ({ page }) => {
  await seedWritten(
    page,
    '```mermaid\nflowchart LR\n  X[click me] --> Y[next]\n  Z[script] --> Y\n  click X "https://example.com" "tip"\n  click Z "javascript:window.__xss=4"\n```\n\nAfter.',
  )
  const svg = notesEditor(page).locator('[data-note-diagram="ready"] svg')
  await expect(svg).toContainText('click me')
  await expect(svg.locator('a')).toHaveCount(0)
  const url = page.url()
  for (const name of ['script', 'click me']) {
    await svg.locator('g.node', { hasText: name }).click()
    // The press took the cursor into the source.
    await expect(svg).toHaveCount(0)
    await notesEditor(page).locator('.cm-line', { hasText: 'After.' }).click()
    await expect(svg).toBeVisible()
  }
  expect(page.url()).toBe(url)
  expect(page.context().pages()).toHaveLength(1)
  expect(await page.evaluate(() => (window as { __xss?: number }).__xss)).toBeUndefined()
})

// -------------------------------------------------------------- what is refused (the Markdown path)

/**
 * Every injection in one note, and then the page is asked what it became. Collected as a list so a
 * failure names the one that got through rather than only the first.
 */
const INJECTIONS = [
  '<script>window.__xss = "script"</script>',
  '<img src=x onerror="window.__xss = \'onerror\'">',
  "[点我](javascript:window.__xss='href')",
  '<iframe src="https://example.invalid/"></iframe>',
  '<div onclick="window.__xss=\'raw\'">一段原始 HTML</div>',
  '<style>body{display:none}</style>',
]

for (const { where, seed, block } of VIEWS)
  test(`a note cannot smuggle a script, a handler, a javascript: link or an iframe, ${where}`, async ({
    page,
  }) => {
    const alerts: string[] = []
    page.on('dialog', (d) => {
      alerts.push(d.message())
      void d.dismiss()
    })
    await seed(page, INJECTIONS.join('\n\n'))
    const notes = block(page)
    // Wait for the pipeline. Until the code that draws it arrives, a stand-in shows the note's own
    // characters as plain text -- which contains no script, no handler and no iframe either, so every
    // assertion below is already true on that frame. `[data-note-md]` is `NoteMarkdown`'s own; the
    // editor has lines, which its stand-in has not.
    await expect(notes).toBeVisible()
    if (where !== 'read') await expect(notes.locator('.cm-line').first()).toBeVisible()

    // Nothing executed, and nothing that could execute is in the tree.
    expect(
      await page.evaluate(() => (window as unknown as { __xss?: string }).__xss),
    ).toBeUndefined()
    expect(alerts).toEqual([])
    await expect(notes.locator('script')).toHaveCount(0)
    await expect(notes.locator('iframe')).toHaveCount(0)
    // CodeMirror sets an empty picture of its own, with no address, beside what it draws in a line.
    await expect(notes.locator('img:not(.cm-widgetBuffer)')).toHaveCount(0)
    await expect(notes.locator('img[src], img[srcset]')).toHaveCount(0)
    await expect(notes.locator('style')).toHaveCount(0)
    await expect(notes.locator('[onclick], [onerror], [onload]')).toHaveCount(0)
    await expect(notes.locator('a[href^="javascript:"]')).toHaveCount(0)

    // The one rule about the page and not the subtree: a `<style>` in a note that survived
    // would style everything, so the body must still be visible.
    await expect(page.locator('body')).toBeVisible()
    // Sanitising is not blanking: the `javascript:` link keeps its words and loses only its href.
    await expect(notes).toContainText('点我')
    // Raw HTML never reaches the sanitiser: with no `rehype-raw`, `mdast-util-to-hast` drops the
    // `html` node. A div on its own line is a block, so its tags and the words between them are one
    // node and go together -- unlike inline `<b>x</b>`, whose text stays as prose. Both are pinned
    // in `markdown.test.tsx`; this is the same rule seen from the page. The editor shows it as typed.
    if (where === 'read') await expect(notes).not.toContainText('一段原始 HTML')
    else await expect(notes).toContainText('<div onclick=')

    // Measured on the DOM rather than on a screenshot: no attribute anywhere under the note begins
    // with `on`, whatever its spelling.
    const handlers = await notes.evaluate((root) =>
      [...root.querySelectorAll('*')]
        .flatMap((el) => [...el.attributes].map((a) => a.name))
        .filter((name) => name.toLowerCase().startsWith('on')),
    )
    expect(handlers).toEqual([])
  })

// ----------------------------------------------------------------- what is refused (the mermaid path)

for (const { where, seed, block } of VIEWS)
  test(`a diagram’s own stylesheet fetches nothing as it is drawn, ${where}`, async ({ page }) => {
    const stray: string[] = []
    page.on('request', (r) => {
      if (r.url().includes('127.0.0.1:9')) stray.push(r.url())
    })
    await seed(
      page,
      [
        '```mermaid\n%%{init: {"themeCSS": ".node rect{fill:url(http://127.0.0.1:9/a.png)}"}}%%\ngraph TD\n  A --> B\n```',
        '```mermaid\n---\nconfig:\n  themeCSS: ".node rect{fill:url(http://127.0.0.1:9/b.png)}"\n---\ngraph TD\n  C --> D\n```',
        '```mermaid\n%%{init: {"fontFamily": "x;background:url(http://127.0.0.1:9/c.png)"}}%%\ngraph TD\n  E --> F\n```',
      ].join('\n\n'),
    )
    await expect(block(page).locator('[data-note-diagram="ready"] svg')).toHaveCount(3)
    await page.waitForLoadState('networkidle')
    expect(stray).toEqual([])
  })

for (const { where, seed, block } of VIEWS)
  test(`a mermaid diagram cannot break out of its own svg or its own stylesheet, ${where}`, async ({
    page,
  }) => {
    const alerts: string[] = []
    const stray: string[] = []
    page.on('dialog', (d) => {
      alerts.push(d.message())
      void d.dismiss()
    })
    // Any request a diagram's CSS could cause. 127.0.0.1:9 is the discard port: a fetch to it is
    // visible here and harmless everywhere.
    page.on('request', (r) => {
      if (r.url().includes('127.0.0.1:9')) stray.push(r.url())
    })

    const diagrams = [
      // A label that tries to close the stylesheet mermaid wrote and start an element of its own --
      // the mutation-XSS shape: text that re-parses as markup.
      '```mermaid\ngraph TD;\n  A["</style><img src=x onerror=\'window.__xss=1\'>"] --> B[ok];\n```',
      // A click directive, which is how a diagram asks for a navigable target.
      '```mermaid\ngraph TD;\n  C[c] --> D[d];\n  click C "javascript:window.__xss=2"\n```',
      // An init directive turning HTML labels back on, which is how a label becomes a foreignObject
      // full of markup.
      '```mermaid\n%%{init: {"flowchart": {"htmlLabels": true}}}%%\ngraph TD;\n  E["<img src=x onerror=\'window.__xss=3\'>"] --> F[f];\n```',
      // CSS with a network fetch in it, reached through a classDef rather than through a style tag.
      '```mermaid\ngraph TD;\n  G[g];\n  classDef bad fill:url(http://127.0.0.1:9/p.png);\n  class G bad;\n```',
    ]
    await seed(page, diagrams.join('\n\n'))
    const notes = block(page)
    /**
     * Every fence settled, rendered or refused. Waited for, not counted: `count()` does not retry, so
     * it reads 0 before the Markdown chunk has loaded, and every assertion below would pass on an
     * empty subtree.
     */
    await expect(notes.locator('[data-note-diagram]')).toHaveCount(4, { timeout: 20000 })
    await expect(notes.locator('[data-note-diagram="drawing"]')).toHaveCount(0, { timeout: 20000 })

    expect(
      await page.evaluate(() => (window as unknown as { __xss?: unknown }).__xss),
    ).toBeUndefined()
    expect(alerts).toEqual([])
    await expect(notes.locator('svg img')).toHaveCount(0)
    await expect(notes.locator('svg foreignObject')).toHaveCount(0)
    await expect(notes.locator('svg a')).toHaveCount(0)
    await expect(notes.locator('svg script')).toHaveCount(0)
    // DOMPurify's svg profile allowlists no `style` attribute here, and the config forbids it.
    await expect(notes.locator('svg [style]')).toHaveCount(0)
    const handlers = await notes.evaluate((root) =>
      [...root.querySelectorAll('svg *')]
        .flatMap((el) => [...el.attributes].map((a) => a.name))
        .filter((name) => name.toLowerCase().startsWith('on')),
    )
    expect(handlers).toEqual([])

    /**
     * Every rule that survived is anchored to its own diagram: an inline svg's `<style>` is not
     * scoped, so this is what keeps a diagram from restyling the app. Read off the CSSOM, the same
     * place `scopeDiagramStyles` deletes from.
     */
    const selectors = await notes.evaluate((root) =>
      [...root.querySelectorAll('style')].flatMap((el) =>
        [...(el.sheet?.cssRules ?? [])].map((rule) =>
          rule instanceof CSSStyleRule ? rule.selectorText : `@ ${rule.cssText.slice(0, 40)}`,
        ),
      ),
    )
    expect(
      selectors.length,
      'a diagram still carries the stylesheet that makes it legible',
    ).toBeGreaterThan(0)
    expect(selectors.filter((s) => !s.startsWith('#ctws-diagram-'))).toEqual([])
    const css = await notes.evaluate((root) =>
      [...root.querySelectorAll('style')]
        .flatMap((el) => [...(el.sheet?.cssRules ?? [])].map((r) => r.cssText))
        .join('\n'),
    )
    expect(css).not.toContain('url(')
    expect(stray, 'no diagram CSS reached the network').toEqual([])
  })

// --------------------------------------------------------------------- what is not downloaded

/** Every URL the page asked for, so the absence of one can be asserted. */
function watchRequests(page: Page): string[] {
  const urls: string[] = []
  page.on('request', (r) => urls.push(r.url()))
  return urls
}

const fetched = (urls: string[], what: RegExp) => urls.filter((u) => what.test(u))
const KATEX = /katex/i
const MERMAID = /mermaid/i

const PLAIN = [
  { ...VIEWS[0], strong: 'strong', item: 'li' },
  { ...VIEWS[1], strong: '.cm-md-strong', item: '.cm-md-bullet' },
] as const

/**
 * What is in the bytes, not in the file names. The three tests below watch requests, which miss a
 * renderer bundled into a chunk the page loads anyway: a static `import 'rehype-katex'` puts KaTeX
 * inside the Markdown chunk and no URL ever says "katex". Mutating `NoteMarkdown` that way left all
 * three green, so this reads every script and stylesheet the page loaded.
 *
 * The fingerprints exist in the vendors' bundles and in no source file of this app: `katex-mathml`
 * is a class KaTeX emits, `flowchart-v2` a diagram id mermaid registers. A string, not a byte
 * count, so it cannot become a threshold raised until it is green.
 */
for (const { where, seed, block, strong } of PLAIN)
  test(`no chunk a plain note loads contains KaTeX or mermaid, ${where}`, async ({ page }) => {
    const urls = watchRequests(page)
    await seed(page, '先问清需求，再排期。\n\n- 一条\n- 两条\n\n**要紧的**那条先做。')
    await expect(block(page).locator(strong)).toHaveText('要紧的')

    const assets = [...new Set(urls.filter((u) => /\/assets\/[^/]+\.(?:js|css)$/.test(u)))]
    expect(assets.length, 'the page loaded its own code').toBeGreaterThan(1)
    const carries: string[] = []
    for (const url of assets) {
      const body = await (await page.request.get(url)).text()
      if (body.includes('katex-mathml')) carries.push(`${url} carries KaTeX`)
      if (body.includes('flowchart-v2')) carries.push(`${url} carries mermaid`)
    }
    expect(carries).toEqual([])
  })

for (const { where, seed, block, strong, item } of PLAIN)
  test(`a plain note fetches neither mermaid nor katex, ${where}`, async ({ page }) => {
    const urls = watchRequests(page)
    await seed(page, '先问清需求，再排期。\n\n- 一条\n- 两条\n\n**要紧的**那条先做。')
    // The note really did render through the Markdown pipeline -- otherwise "nothing was fetched"
    // would be true for the boring reason.
    await expect(block(page).locator(strong)).toHaveText('要紧的')
    await expect(block(page).locator(item).first()).toBeVisible()

    expect(fetched(urls, KATEX), 'katex must not be fetched for a note without maths').toEqual([])
    expect(
      fetched(urls, MERMAID),
      'mermaid must not be fetched for a note without a diagram',
    ).toEqual([])
  })

test('a note with maths fetches katex and still not mermaid', async ({ page }) => {
  const urls = watchRequests(page)
  await seedRead(page, '面积 $\\pi r^2$ 。')
  await expect(notesBlock(page).locator('.katex').first()).toBeVisible()
  expect(fetched(urls, KATEX).length, 'katex arrives when a note needs it').toBeGreaterThan(0)
  expect(fetched(urls, MERMAID)).toEqual([])
})

for (const { where, seed, block } of VIEWS)
  test(`a note with a diagram fetches mermaid and still not katex, ${where}`, async ({ page }) => {
    const urls = watchRequests(page)
    await seed(page, '```mermaid\ngraph TD; A-->B;\n```')
    await expect(block(page).locator('[data-note-diagram="ready"] svg')).toBeVisible()
    expect(fetched(urls, MERMAID).length, 'mermaid arrives when a note needs it').toBeGreaterThan(0)
    expect(fetched(urls, KATEX)).toEqual([])
  })

test("KaTeX's stylesheet ships only woff2, like the app's own two faces", async ({ page }) => {
  /**
   * KaTeX lists a `.woff` and a `.ttf` after each `.woff2`, across twenty faces -- about 700 KB of
   * files no browser that can run this app will ever ask for. The Vite plugin that strips
   * @fontsource's `.woff` strips KaTeX's too (apps/web/vite.config.ts); `font.spec.ts` covers the
   * app's own stylesheet, this the KaTeX one.
   */
  await seedRead(page, '面积 $\\pi r^2$ 。')
  await expect(notesBlock(page).locator('.katex').first()).toBeVisible()
  const href = await page.evaluate(() =>
    [...document.styleSheets]
      .map((s) => s.href)
      .find((url): url is string => !!url?.includes('katex')),
  )
  expect(href, 'the page should have loaded a built KaTeX stylesheet').toBeTruthy()
  const css = await (await page.request.get(href as string)).text()
  expect(css).toContain('.woff2')
  expect(css.match(/url\([^)]*\.(?:woff|ttf)\)/g) ?? []).toEqual([])
})

// ------------------------------------------------------------------------- the writing mode

/** The full screen's editor: the one editor, at the reading measure. */
const writingSource = (page: Page) => page.getByRole('textbox', { name: 'Writing' })

test('the full-screen writing mode round-trips the source unchanged', async ({ page }) => {
  const pid = await seedTaskNotes(page, '第一行\n\n第二段')
  // The pane holds the note as it is stored.
  await expect
    .poll(() => editorText(page.getByRole('textbox', { name: 'Notes', exact: true })))
    .toBe('第一行\n\n第二段')

  await page.getByRole('button', { name: 'Full screen' }).click()
  await expect(writingSource(page)).toBeFocused()
  await expect.poll(() => editorText(writingSource(page))).toBe('第一行\n\n第二段')

  const written =
    '# 标题\n\n| a | b |\n| - | - |\n| 1 | 2 |\n\n$x^2$\n\n```mermaid\ngraph TD; A-->B;\n```'
  await writingSource(page).fill(written)
  // The editor draws what is written, off the cursor's line: no preview beside it.
  const writing = page.getByRole('dialog', { name: '读一下' })
  await expect(writing.locator('.cm-md-h1')).toHaveText('标题')
  await expect(writing.locator('table.cm-md-table')).toBeVisible()

  await page.getByRole('button', { name: 'Leave full screen' }).click()
  await expect(writingSource(page)).toHaveCount(0)

  // The source is what the server kept, never the rendered HTML.
  await expect.poll(async () => (await serverTask(page, pid, '读一下')).notes).toBe(written)
})

test('Back out of the writing mode leaves it, and what was written is saved', async ({ page }) => {
  const pid = await seedTaskNotes(page, '原文')
  // Opened again by the app's own links, so Back stays inside it.
  await page.keyboard.press('Escape')
  await navLink(page, 'Projects').click()
  await openProject(page, 'P')
  await openRow(page, '读一下')
  await taskNotes(page)
  await page.getByRole('button', { name: 'Full screen' }).click()
  await writingSource(page).click()
  await page.keyboard.press('End')
  await page.keyboard.type('，又写了一段')
  await page.goBack()
  await expect(page).toHaveURL(new RegExp(`/projects/${pid}$`))
  await expect(writingSource(page)).toHaveCount(0)
  await expect
    .poll(async () => (await serverTask(page, pid, '读一下')).notes)
    .toBe('原文，又写了一段')
})

test('full screen: the outline when there are headings, Ctrl F, and Esc leaves', async ({
  page,
}) => {
  await seedTaskNotes(page, 'No headings here.')
  await page.getByRole('button', { name: 'Full screen' }).click()
  const layer = page.getByRole('dialog', { name: '读一下' })
  // No headings, no outline: the text alone, in the middle.
  await expect(writingSource(page)).toBeFocused()
  // The status bar stays in sight below it: vim's mode is written there. Outside
  // the layer, so out of the accessibility tree while it is open: found by its markup.
  const status = (await page.locator('footer[aria-label="Status"]').boundingBox())!
  const cover = (await layer.boundingBox())!
  expect(cover.y + cover.height).toBeLessThanOrEqual(status.y + 0.5)
  await expect(layer.getByRole('navigation', { name: 'Outline' })).toHaveCount(0)
  await page.keyboard.press('ControlOrMeta+End')
  await page.keyboard.type('\n\n## Plan\n\nThe plan.')
  await expect(layer.getByRole('navigation', { name: 'Outline' }).getByRole('button')).toHaveText([
    'Plan',
  ])

  await page.keyboard.press('ControlOrMeta+f')
  const bar = layer.getByRole('search', { name: 'Find in this note' })
  await page.keyboard.type('plan')
  await expect(bar).toContainText('1 of 2')
  // Esc in the bar closes the bar, not the layer.
  await page.keyboard.press('Escape')
  await expect(bar).toHaveCount(0)
  await expect(layer).toBeVisible()
  await expect(writingSource(page)).toBeFocused()
  // Esc on an open `@` list closes the list, not the layer.
  await apiPost(page, '/people', { name: 'Mira Chen' })
  await page.keyboard.type(' @Mi')
  const list = page.getByRole('listbox')
  await expect(list.getByRole('option').first()).toContainText('Mira Chen')
  await page.keyboard.press('Escape')
  await expect(list).toHaveCount(0)
  await expect(layer).toBeVisible()
  // Esc in the text leaves full screen.
  await page.keyboard.press('Escape')
  await expect(layer).toHaveCount(0)
})

test('the writing mode stands the single-key shortcuts down', async ({ page }) => {
  await seedTaskNotes(page, '原文')
  await page.getByRole('button', { name: 'Full screen' }).click()
  await writingSource(page).fill('')
  await writingSource(page).press('/')
  // `/` is the capture shortcut. Typed into a note it is a slash.
  await expect.poll(() => editorText(writingSource(page))).toBe('/')
  await expect(page.getByRole('dialog', { name: 'Search' })).toHaveCount(0)
})

// ------------------------------------------------------------------------------- 375px, both modes

for (const { where, seed, block } of VIEWS)
  test(`a note full of wide things still has no horizontal scroll at 375, ${where}`, async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 720 })
    await seed(
      page,
      [
        '| 很长的一列标题 | 另一列 | 第三列 | 第四列 |',
        '| --- | --- | --- | --- |',
        '| 内容内容内容内容 | 内容内容 | 内容内容 | 内容内容 |',
        '',
        '```sh',
        'echo "一行很长的命令，长到不可能放进三百七十五像素的视口里面去啊啊啊啊啊"',
        '```',
        '',
        '```mermaid',
        'graph LR;',
        '  这是一个很长的节点名字 --> 另一个很长的节点名字 --> 第三个很长的节点名字;',
        '```',
      ].join('\n'),
    )
    await expect(block(page).locator('[data-note-diagram="ready"] svg')).toBeVisible()
    expect(await sidewaysScroll(page)).toEqual({ doc: 0, body: 0 })
  })

test('a note reads at the size it is written, and a mixed list keeps its bullets', async ({
  page,
}) => {
  await seedRead(page, '- plain\n- [ ] to do\n- [x] did\n\nA line.')
  const items = notesBlock(page).locator('li')
  await expect(items).toHaveCount(3)
  const bullet = (n: number) => items.nth(n).evaluate((el) => getComputedStyle(el).listStyleType)
  expect([await bullet(0), await bullet(1), await bullet(2)]).toEqual(['disc', 'none', 'none'])
  await expect(notesBlock(page).getByText('A line.')).toHaveCSS('font-size', '15px')
})
