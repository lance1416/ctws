import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorSelection, EditorState } from '@codemirror/state'
import { describe, expect, it } from 'vitest'
import { previewDecorations } from './livePreview'

/** A note with the cursor at `‸` (not `|`, which tables are made of), parsed through. */
function note(text: string) {
  const at = text.indexOf('‸')
  const doc = text.replace('‸', '')
  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(at === -1 ? 0 : at),
    extensions: [markdown({ base: markdownLanguage })],
  })
  ensureSyntaxTree(state, state.doc.length, 5000)
  return state
}

/** What the preview does where: the text it covers, and what it is (a widget, hidden, a class). */
function drawn(text: string) {
  const state = note(text)
  return previewDecorations(state).map((r) => {
    const spec = r.value.spec as { widget?: object; class?: string; attributes?: object }
    const what = spec.widget
      ? spec.widget.constructor.name
      : r.value.point && r.from < r.to
        ? 'hidden'
        : (spec.class ?? 'line')
    return [state.sliceDoc(r.from, r.to), what] as const
  })
}

describe('the live preview', () => {
  it('grounds the cursor’s line, and only that one; not a selection, which it would hide', () => {
    expect(drawn('one\ntw‸o\nthree').filter(([, w]) => w === 'cm-md-active')).toHaveLength(1)
    const state = EditorState.create({
      doc: 'one\ntwo',
      selection: EditorSelection.range(0, 5),
      extensions: [markdown({ base: markdownLanguage })],
    })
    expect(previewDecorations(state).some((r) => r.value.spec.class === 'cm-md-active')).toBe(false)
  })

  it('hides a heading’s marks off the cursor’s line, and shows them on it', () => {
    expect(drawn('## Plan\n\nso‸on')).toContainEqual(['## ', 'hidden'])
    expect(drawn('## Pl‸an\n\nsoon')).toContainEqual(['##', 'cm-md-mark'])
    // The heading's own step either way: the text never changes size.
    expect(drawn('## Pl‸an')).toContainEqual(['', 'cm-md-h2'])
    for (const [marks, step] of [
      ['#', 'cm-md-h1'],
      ['###', 'cm-md-h3'],
      ['####', 'cm-md-h4'],
      ['######', 'cm-md-h4'],
    ] as const)
      expect(drawn(`${marks} Plan\n\n‸`)).toContainEqual(['', step])
  })

  it('holds a link’s arrow to its last letter, whole, and to a comma after it', () => {
    const held = (text: string) =>
      drawn(text)
        .filter(([, w]) => w === 'cm-md-link-end')
        .map(([words]) => words)
    const url = '(https://example.com)'
    expect(held(`the [plan]${url}, then\n\n‸`)).toEqual([`n]${url},`])
    expect(held(`the [plan]${url} then\n\n‸`)).toEqual(['n'])
    // On the cursor's line the address comes next, and may wrap, whatever is after it.
    for (const after of [', then', '，然后', '然后', ''])
      expect(held(`‸the [plan]${url}${after}`)).toEqual(['n'])
    expect(held(`[计划👩‍💻]${url}\n\n‸`)).toEqual(['👩‍💻'])
    expect(held(`[a **plan**]${url}\n\n‸`)).toEqual(['n**'])
    expect(held(`[bad](javascript:alert(1)), []${url}\n\n‸`)).toEqual([])
  })

  it('draws a link and a mention with no words, as they are while one is typed', () => {
    const person = 'ctws://person/01a18f86-c7d2-7431-b071-f14f685fdd6f'
    for (const text of ['[](https://a.com)', `[](${person})`, `[@](${person})`]) {
      expect(() => drawn(`‸${text}`), text).not.toThrow()
      expect(() => drawn(`${text}\n\n‸`), text).not.toThrow()
    }
  })

  it('gives an arrow only to an address that opens: not a picture’s, nor a definition’s', () => {
    const arrows = (text: string) =>
      drawn(`${text}\n\n‸`).filter(([, w]) => w === 'OpenLinkWidget').length
    for (const opens of [
      'https://a.com',
      'www.a.com',
      '<https://a.com>',
      'm@a.com',
      '[a](mailto:m@a.com)',
    ])
      expect(arrows(`see ${opens} now`), opens).toBe(1)
    for (const refused of [
      '![a](https://a.com/b.png)',
      '![https://a.com](https://a.com/b.png)',
      '[a]: https://a.com',
      '[a]: <https://a.com>',
      '<ftp://a.com/x>',
      '[a](file:///etc/passwd)',
      '`https://a.com`',
    ])
      expect(arrows(refused), refused).toBe(0)
  })

  it('hides bold and code marks off the line, styling the words either way', () => {
    const away = drawn('say **soon** and `x`\n\n‸')
    expect(away).toContainEqual(['**', 'hidden'])
    expect(away).toContainEqual(['`', 'hidden'])
    expect(away).toContainEqual(['**soon**', 'cm-md-strong'])
    const here = drawn('say **so‸on**')
    expect(here).toContainEqual(['**', 'cm-md-mark'])
    expect(here).not.toContainEqual(['**', 'hidden'])
  })

  it('draws a mention as its chip off the line, and as its words on it, never its address', () => {
    const link = '[@Mira Chen](ctws://person/01a18f86-c7d2-7431-b071-f14f685fdd6f)'
    expect(drawn(`With ${link} today\n\n‸`)).toContainEqual([link, 'MentionWidget'])
    const here = drawn(`With ${link} to‸day`)
    // Only its `@` a mark; the name in the text's own face.
    expect(here).toContainEqual(['@', 'cm-md-mark'])
    expect(here).toContainEqual(['Mira Chen', 'cm-md-mention'])
    expect(here).toContainEqual(['[', 'hidden'])
    expect(here).toContainEqual(['](ctws://person/01a18f86-c7d2-7431-b071-f14f685fdd6f)', 'hidden'])
  })

  it('draws a task’s box off the line, and its `- [ ]` on it', () => {
    expect(drawn('- [ ] Call\n- [x] Done\n\n‸')).toEqual(
      expect.arrayContaining([
        ['- [ ]', 'CheckboxWidget'],
        ['- [x]', 'CheckboxWidget'],
      ]),
    )
    const here = drawn('- [ ] Ca‸ll')
    expect(here).toContainEqual(['- [ ]', 'cm-md-mark cm-md-box cm-md-box-task'])
    expect(here.some(([, w]) => w === 'CheckboxWidget')).toBe(false)
  })

  /** How far in each line of a list starts, and what is boxed before its words, in rem. */
  function places(text: string) {
    const state = note(text)
    const lines = new Map<number, { words: number; lead: number; boxes: [string, number][] }>()
    const styled = previewDecorations(state).flatMap((r) => {
      const { style = '' } = (r.value.spec as { attributes?: { style?: string } }).attributes ?? {}
      const of = (name: string) => Number(new RegExp(`--md-${name}:([\\d.]+)rem`).exec(style)?.[1])
      return style ? [{ r, of }] : []
    })
    const at = (pos: number) => state.doc.lineAt(pos).number
    for (const { r, of } of styled)
      if (r.from === r.to)
        lines.set(at(r.from), { words: of('words'), lead: of('lead'), boxes: [] })
    for (const { r, of } of styled)
      if (r.from < r.to)
        lines.get(at(r.from))?.boxes.push([state.sliceDoc(r.from, r.to), of('box')])
    return lines
  }

  it('sets a list’s lines in to where their words start, the same with the cursor there or not', () => {
    const text = [
      '- one',
      '  - two',
      '\t- three',
      '1. a',
      'joined',
      '',
      '   more',
      '- [ ] task',
      '  - [x] under',
      '',
      'Between',
      '',
      '9. nine',
      '10. ten',
      '',
      '    - under ten',
    ]
    const none = undefined
    const starts = [1.5, 3, 4.5, 1.5, 1.5, none, 1.5, 1.625, 3.25, none, none, none, 1.7125, 1.7125]
    for (let on = 0; on < text.length; on++) {
      const got = places(text.map((l, i) => (i === on ? `${l}‸` : l)).join('\n'))
      expect(starts.map((_, i) => got.get(i + 1)?.words)).toEqual(starts)
      expect(got.get(16)?.words).toBeCloseTo(3.2125)
      for (const [n, { lead, boxes }] of got)
        // What is drawn back is what the boxes take up, so the words start where the rows do.
        expect(
          boxes.reduce((sum, [, w]) => sum + w, 0),
          `line ${n}`,
        ).toBeCloseTo(lead)
      expect(got.get(5)).toEqual({ words: 1.5, lead: 0, boxes: [] })
      expect(got.get(7)?.boxes).toEqual([['   ', 1.5]])
    }
  })

  it('places two marks on a line, an empty item, a list in a quote and a quote in a list', () => {
    expect(places('- - both\n\n‸').get(1)).toMatchObject({ words: 3, lead: 3 })
    expect(places('- ‸').get(1)?.boxes).toEqual([
      ['-', 0.4875],
      [' ', 1.0125],
    ])
    expect(places('-‸').get(1)).toMatchObject({ words: 1.5, lead: 0.4875 })
    expect(places('> - in\n>   - deeper\n\n‸').get(2)).toMatchObject({ words: 3, lead: 3 })
    expect(places('- a\n  > q\n\n‸').get(2)).toEqual({
      words: 1.5,
      lead: 1.5,
      boxes: [['  ', 1.5]],
    })
    // Not what is set as a block of its own.
    const block = places('- a\n\n  ```js\n  x\n  ```\n\n‸')
    expect([...block.keys()]).toEqual([1])
    expect(drawn('- ```js\n  x‸\n  ```')).toContainEqual(['-', 'cm-md-mark'])
  })

  it('goes less far in past six levels, so the words keep their room', () => {
    const deep = Array.from({ length: 10 }, (_, i) => `${'  '.repeat(i)}- level`).join('\n')
    const got = places(`${deep}\n\n‸`)
    expect(got.get(6)?.words).toBe(9)
    expect(got.get(7)?.words).toBe(9.75)
    expect(got.get(10)?.words).toBe(12)
  })

  it('draws a link’s words off the line; on it, its marks and its address cut short', () => {
    expect(drawn('[Stripe docs](https://stripe.com/docs)\n\n‸')).toContainEqual(['[', 'hidden'])
    const here = drawn('[Stripe‸ docs](https://stripe.com/docs)')
    expect(here).toContainEqual(['stripe.com/docs', 'EllipsisWidget'])
  })

  it('draws an address on its own as a link, its <> marks, and puts what opens a link after it', () => {
    const away = drawn('see <https://a.example/b> and www.a.example\n\n‸')
    expect(away).toContainEqual(['https://a.example/b', 'cm-md-link'])
    expect(away).toContainEqual(['<', 'hidden'])
    expect(away).toContainEqual(['www.a.example', 'cm-md-link'])
    const openers = (text: string) =>
      drawn(text).filter(([, what]) => what === 'OpenLinkWidget').length
    expect(openers('see <https://a.example/b> and www.a.example\n\n‸')).toBe(2)
    expect(openers('[a](https://a.example)‸')).toBe(1)
    for (const none of [
      '[a](javascript:alert(1))',
      '[a](data:text/html,b)',
      '`https://a.example`',
      '```\nhttps://a.example\n```',
      '![a](https://a.example/b.png)',
      '[a]: https://a.example',
      '[@Mira Chen](ctws://person/01a18f86-c7d2-7431-b071-f14f685fdd6f)',
    ])
      expect(openers(`${none}\n\n‸`), none).toBe(0)
  })

  it('draws a table and a formula block whole until the cursor enters them', () => {
    const table = '| Thing | Size |\n| --- | --- |\n| Payments | 40 |'
    expect(drawn(`${table}\n\n‸`)).toContainEqual([table, 'TableWidget'])
    expect(drawn(`| Thing | Si‸ze |\n| --- | --- |\n| Payments | 40 |`)).not.toContainEqual([
      table,
      'TableWidget',
    ])
    const formula = '$$\np = 1 - (1 - r)^n\n$$'
    expect(drawn(`${formula}\n\n‸`)).toContainEqual([formula, 'MathWidget'])
    expect(drawn(`$$\np = 1 - (1 - r)^n‸\n$$`)).not.toContainEqual([formula, 'MathWidget'])
  })

  it('draws inline maths off the line, and never a dollar inside code', () => {
    expect(drawn('Euler: $e^{i\\pi}$\n\n‸')).toContainEqual(['$e^{i\\pi}$', 'MathWidget'])
    expect(drawn('cost `$5 and $6`\n\n‸').some(([, what]) => what === 'MathWidget')).toBe(false)
  })

  it('breaks the line at a <br> off the line, and shows it on it', () => {
    expect(drawn('one<br>two<BR /> three\n\n‸')).toEqual([
      ['', 'cm-md-active'],
      ['<br>', 'BreakWidget'],
      ['<BR /> ', 'BreakWidget'],
    ])
    expect(drawn('one<br>tw‸o').some(([, what]) => what === 'BreakWidget')).toBe(false)
    // At a line's end, and alone on one, the line breaks there already.
    expect(drawn('one<br>\ntwo\n\n‸')).toContainEqual(['<br>', 'hidden'])
    expect(drawn('one\n\n<br>\ntwo<br>three\n\n‸')).toEqual(
      expect.arrayContaining([
        ['<br>', 'hidden'],
        ['<br>', 'BreakWidget'],
      ]),
    )
    for (const text of ['`one<br>two`', 'one\\<br>two', 'one<br class="x">two', '<b>a</b>'])
      expect(
        drawn(`${text}\n\n‸`).some(([t, what]) => /<br/.test(t) && what !== 'cm-md-code'),
        text,
      ).toBe(false)
  })

  it('gives a fence a head with its language until the cursor enters it', () => {
    const away = drawn('```ts\nconst a = 1\n```\n\n‸')
    expect(away).toContainEqual(['```ts', 'CodeHeadWidget'])
    expect(away).toContainEqual(['```', 'hidden'])
    expect(drawn('```ts\nconst a‸ = 1\n```').some(([, w]) => w === 'CodeHeadWidget')).toBe(false)
  })
})
