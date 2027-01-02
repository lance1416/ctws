import {
  deleteCharBackward,
  deleteCharForward,
  deleteGroupBackward,
  deleteGroupForward,
  history,
  undo,
} from '@codemirror/commands'
import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree } from '@codemirror/language'
import { EditorSelection, EditorState, type Transaction } from '@codemirror/state'
import type { Decoration } from '@codemirror/view'
import { describe, expect, it } from 'vitest'
import { focusMoved, livePreview, previewDecorations } from './livePreview'
import { DiagramWidget } from './widgets'

/** A note with the cursor at `‸` (not `|`, which tables are made of), parsed through. */
function note(text: string) {
  const at = text.indexOf('‸')
  const doc = text.replace('‸', '')
  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(at === -1 ? 0 : at),
    extensions: [markdown({ base: markdownLanguage })],
  })
  // Read through, however slow the machine; the next state has the tree.
  ensureSyntaxTree(state, state.doc.length, 5000)
  return state.update({}).state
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

const EVERYTHING = `# Plan for *it*

One **two** \`code\`, [a site](https://example.com/a), then $x+1$.
More of [@Mira](ctws://person/0b9d6c0e-6a3c-4b53-9d0c-1d2f3a4b5c6d) and <https://b.example>.

- one
  - [ ] in *it*
  - [x] done
  ${''}
10. ten
	

   ${''}
> - quoted
> on, <br> and on
>   ${''}

| a | b |
| - | - |
| 1 | 2 |

\`\`\`js
let a = 1
\`\`\`
$$
y^2
$$

---
[the doc][doc]

[doc]: https://example.com/doc`

describe('the live preview', () => {
  it('drawn anew only where the cursor is, is what it is drawn whole', () => {
    const at = note(EVERYTHING)
    let state = EditorState.create({
      doc: at.doc,
      extensions: [markdown({ base: markdownLanguage }), livePreview],
    })
    ensureSyntaxTree(state, state.doc.length, 5000)
    // A change of nothing: the tree is read again, whole.
    state = state.update({
      changes: { from: 0, insert: '' },
      effects: focusMoved.of(true),
    }).state
    const said = (from: number, to: number, d: Decoration) =>
      `${from}-${to} ${d.spec.widget?.constructor.name ?? d.spec.class ?? JSON.stringify(d.spec.attributes) ?? 'hidden'}`
    expect(state.field(livePreview).read.all.size).toBeGreaterThan(30)
    const size = state.doc.length
    for (let from = 0; from <= size; from += 1)
      for (const to of [from, Math.min(size, from + 40)]) {
        state = state.update({ selection: EditorSelection.range(from, to) }).state
        const { all, outer } = state.field(livePreview)
        const drawn: string[] = []
        for (const set of [all, outer])
          set.between(0, size, (a, b, d) => void drawn.push(said(a, b, d)))
        const whole = previewDecorations(state).map((r) => said(r.from, r.to, r.value))
        expect(drawn.sort(), `${from} to ${to}`).toEqual(whole.sort())
      }
  })

  it('grounds the cursor’s line, and only that one; not a selection, which it would hide', () => {
    expect(drawn('one\ntw‸o\nthree').filter(([, w]) => w === 'cm-md-active')).toHaveLength(1)
    const state = EditorState.create({
      doc: 'one\ntwo',
      selection: EditorSelection.range(0, 5),
      extensions: [markdown({ base: markdownLanguage })],
    })
    expect(previewDecorations(state).some((r) => r.value.spec.class === 'cm-md-active')).toBe(false)
  })

  it('draws code with a mark after it as two parts of one box, and any other code whole', () => {
    const boxes = (text: string) =>
      drawn(`${text}\n\n‸`).filter(([, what]) => what.startsWith('cm-md-code'))
    for (const after of ['.', ', then', '**.', ') and'])
      expect(boxes(`${after === '**.' ? '**' : ''}\`code\`${after}`)).toEqual([
        ['`cod', 'cm-md-code cm-md-code-head'],
        ['e`', 'cm-md-code cm-md-code-end'],
      ])
    for (const text of ['`code`', '`code` then.', 'a `code` b'])
      expect(boxes(text)).toEqual([['`code`', 'cm-md-code']])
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

  it('says a heading’s line is one, and its level', () => {
    const lines = previewDecorations(note('# One\n\n##### Five\n\n‸')).flatMap((r) => {
      const { attributes } = r.value.spec as { attributes?: Record<string, string> }
      return attributes?.role === 'heading' ? [attributes['aria-level']] : []
    })
    expect(lines).toEqual(['1', '5'])
  })

  it('gives a link’s last letter, whole, the room of the arrow after it', () => {
    const held = (text: string) =>
      drawn(text)
        .filter(([, w]) => w === 'cm-md-link-end')
        .map(([words]) => words)
    const url = '(https://example.com)'
    for (const text of [`the [plan]${url}, then\n\n‸`, `‸the [plan]${url} then`, `[plan]${url}‸`])
      expect(held(text), text).toEqual(['n'])
    expect(held(`[计划👩‍💻]${url}\n\n‸`)).toEqual(['👩‍💻'])
    expect(held(`[a **plan**]${url}\n\n‸`)).toEqual(['n**'])
    expect(held('see www.a.com and m@a.net\n\n‸')).toEqual(['m', 't'])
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

  it('draws a member as the name, on the cursor’s line and off it, never the address', () => {
    const address = '](ctws://member/01a18f86-c7d2-7431-b071-f14f685fdd6f)'
    for (const text of [
      `With [@Maya Lindqvist${address} to‸day`,
      `With [@Maya Lindqvist${address} today\n\n‸`,
    ]) {
      const all = drawn(text)
      expect(all, text).toContainEqual(['[', 'hidden'])
      expect(all, text).toContainEqual(['@Maya Lindqvist', 'cm-md-member'])
      expect(all, text).toContainEqual([address, 'hidden'])
      expect(all.map(([, what]) => what).join(' '), text).not.toMatch(/Widget|cm-md-link/)
    }
    const off = drawn(String.raw`[@Maya \[art\]${address}.` + '\n\n‸')
    expect(off.filter(([words]) => words === '\\')).toEqual([
      ['\\', 'hidden'],
      ['\\', 'hidden'],
    ])
  })

  it('draws the tag of a line that became a task on the cursor’s line too, and no other', () => {
    const task = '[@Ask Sam](ctws://task/01a18f86-c7d2-7431-b071-f14f685fdd6f)'
    expect(drawn(`- [ ] Ask‸ Sam ${task}`)).toContainEqual([task, 'MentionWidget'])
    expect(drawn(`Ask‸ ${task} today`)).not.toContainEqual([task, 'MentionWidget'])
  })

  it('draws a task’s box off the line, and its `- [ ]` on it', () => {
    expect(drawn('- [ ] Call\n- [x] Done\n\n‸')).toEqual(
      expect.arrayContaining([
        ['- [ ]', 'CheckboxWidget'],
        ['- [x]', 'CheckboxWidget'],
      ]),
    )
    const here = drawn('- [ ] Ca‸ll')
    expect(here).toContainEqual(['- [ ]', 'cm-md-mark cm-md-mark-task'])
    expect(here.some(([, w]) => w === 'CheckboxWidget')).toBe(false)
  })

  /** How far in each line of a list starts, and what is boxed before its words, in rem. */
  function places(text: string) {
    const state = note(text)
    const lines = new Map<number, { words: number; lead: number; boxes: [string, number][] }>()
    const styled = previewDecorations(state).flatMap((r) => {
      const { style = '' } = (r.value.spec as { attributes?: { style?: string } }).attributes ?? {}
      const of = (name: string) => Number(new RegExp(`--md-${name}:([\\d.]+)rem`).exec(style)?.[1])
      return style.includes('--md-') ? [{ r, of }] : []
    })
    const at = (pos: number) => state.doc.lineAt(pos).number
    for (const { r, of } of styled)
      if (r.from === r.to)
        lines.set(at(r.from), { words: of('words'), lead: of('lead'), boxes: [] })
    // The space before the words is on its own, counted in with the box it follows.
    const last = new Set(
      previewDecorations(state).flatMap((r) =>
        (r.value.spec as { class?: string }).class === 'cm-md-space' ? [r.from] : [],
      ),
    )
    for (const { r, of } of styled)
      if (r.from < r.to)
        lines
          .get(at(r.from))
          ?.boxes.push(
            last.has(r.to)
              ? [state.sliceDoc(r.from, r.to + 1), of('box') + 0.28]
              : [state.sliceDoc(r.from, r.to), of('box')],
          )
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
    const starts = [1.5, 3, 4.5, 1.5, none, none, 1.5, 1.625, 3.25, none, none, none, 1.78, 1.78]
    for (let on = 0; on < text.length; on++) {
      const got = places(text.map((l, i) => (i === on ? `${l}‸` : l)).join('\n'))
      expect(starts.map((_, i) => got.get(i + 1)?.words)).toEqual(starts)
      expect(got.get(16)?.words).toBeCloseTo(3.28)
      for (const [n, { lead, boxes }] of got)
        // What is drawn back is what the boxes take up, so the words start where the rows do.
        expect(
          boxes.reduce((sum, [, w]) => sum + w, 0),
          `line ${n}`,
        ).toBeCloseTo(lead)
      expect(got.get(7)?.boxes).toEqual([['   ', 1.5]])
    }
  })

  it('places two marks on a line, an empty item, a list in a quote and a quote in a list', () => {
    expect(places('- - both\n\n‸').get(1)).toMatchObject({ words: 3, lead: 3 })
    expect(places('- ‸').get(1)?.boxes).toEqual([['- ', 1.5]])
    // A mark alone is where it will be once its words come.
    for (const alone of ['-‸', '-\n\n‸', '1.‸'])
      expect(places(alone).get(1), alone).toMatchObject({ words: 1.5, lead: 1.5 })
    expect(places('- a\n  -‸').get(2)).toMatchObject({ words: 3, lead: 3 })
    expect(places('> - in\n>   - deeper\n\n‸').get(2)).toMatchObject({ words: 3, lead: 3 })
    expect(places('- a\n  > q\n\n‸').get(2)).toEqual({
      words: 1.5,
      lead: 1.5,
      boxes: [['  ', 1.5]],
    })
    // The spaces on either side of a quote's mark, in the room of both items.
    const both = places('- a\n  > - b\n  >   joined\n\n‸')
    for (const n of [2, 3]) expect(both.get(n)).toMatchObject({ words: 3, lead: 3 })
    expect(both.get(3)?.boxes).toEqual([['  >   ', 3]])
    expect(places('> - a\n>   joined\n\n‸').get(2)?.boxes).toEqual([['  ', 1.5]])
    expect(places('> - > a\n>   > joined\n\n‸').get(2)?.boxes).toEqual([['  ', 1.5]])
    // Not what is set as a block of its own.
    const block = places('- a\n\n  ```js\n  x\n  ```\n\n‸')
    expect([...block.keys()]).toEqual([1])
    expect(drawn('- ```js\n  x‸\n  ```')).toContainEqual(['-', 'cm-md-mark'])
  })

  it('leaves a line at the edge there, joined to an item or not; the quote’s edge in a quote', () => {
    const words = (text: string, line: number) => places(text).get(line)?.words
    for (const at of ['‸', '\n\n‸']) {
      expect(words(`- one\n- two\nA sentence${at}`, 3)).toBeUndefined()
      expect(words(`- one\n  - two\nA sentence${at}`, 3)).toBeUndefined()
      expect(words(`- one\n  - two\n A sentence${at}`, 3)).toBe(3)
      expect(words(`> - one\n> A sentence${at}`, 2)).toBeUndefined()
      expect(words(`> - one\n>  A sentence${at}`, 2)).toBe(1.5)
      // The quote is itself in an item: its edge is that item's words.
      expect(words(`- a\n  > - b\n  > A sentence${at}`, 3)).toBe(1.5)
    }
  })

  it('has the cursor’s spaces where a letter after them will be', () => {
    for (const [text, line] of [
      ['- one\n  ', 2],
      ['- one\n ', 2],
      ['- one\n  - two\n  ', 3],
      ['- one\n\n  ', 3],
      ['- one\n\n ', 3],
      ['- one\n  - two\n\n  ', 4],
      ['- one\n  - two\n\n    ', 4],
      ['- one\n\n\t', 3],
      ['> - one\n>   ', 2],
      ['1. one\n\n  ', 3],
      ['one\n  ', 2],
    ] as const) {
      const before = places(`${text}‸`).get(line)
      const after = places(`${text}a‸`).get(line)
      expect(before?.words, JSON.stringify(text)).toBe(after?.words)
      expect(before?.lead, JSON.stringify(text)).toBe(after?.lead)
    }
  })

  it('hides a quote’s mark and its space, never the letter after a mark typed without one', () => {
    expect(drawn('> words\n\n‸')).toContainEqual(['> ', 'hidden'])
    expect(drawn('>words\n\n‸')).toContainEqual(['>', 'hidden'])
    expect(drawn('>>words\n\n‸').filter(([, w]) => w === 'hidden')).toEqual([
      ['>', 'hidden'],
      ['>', 'hidden'],
    ])
    expect(places('>words‸').size).toBe(0)
  })

  it('takes a line of spaces for one being typed at the cursor only, not in a selection', () => {
    const text = '- a\n\n  \n  \n\nb'
    const state = EditorState.create({
      doc: text,
      selection: { anchor: 0, head: text.length },
      extensions: [markdown({ base: markdownLanguage })],
    })
    ensureSyntaxTree(state, state.doc.length, 5000)
    const items = (s: EditorState) =>
      previewDecorations(s).filter(
        (r) => (r.value.spec as { class?: string }).class === 'cm-md-item',
      ).length
    expect(items(state)).toBe(1)
    expect(items(state.update({ selection: { anchor: 6 } }).state)).toBe(2)
  })

  it('has a quote’s marks in the room of the spaces before them, where there is enough', () => {
    const total = (text: string) =>
      places(text)
        .get(2)!
        .boxes.map(([t, w]) => [t, w])
    expect(total('- a\n  > b‸')).toEqual([['  > ', 1.5]])
    expect(places('- > b‸').get(1)).toMatchObject({ words: 1.5, lead: 1.5 })
  })

  it('sets the words in further where spaces before the mark need the room', () => {
    for (const [text, words] of [
      [' - a', 1.5],
      ['  - a', 1.5],
      ['   1. a', 2.24],
      ['  - [ ] a', 2.265],
      ['>   - a', 1.5],
      ['> >   - a', 1.5],
      ['- a\n     - b', 3],
      ['- a\n  >   - b', 3],
      ['- a\n  >   words', 1.5],
    ] as const)
      for (const at of [`${text}‸`, `${text}\n\n‸`]) {
        const got = [...places(at).values()].at(-1)!
        // What is drawn back is all the room there is: nothing else is before the words.
        expect(got, at).toMatchObject({ words, lead: words })
        expect(got.boxes.length, at).toBeGreaterThan(0)
      }
    expect(places('   - a‸').get(1)?.boxes).toEqual([['   - ', 1.74]])
    // The quote's mark over the edge, with its space; the spaces after that in the item's room.
    expect(places('>   - a‸').get(1)?.boxes).toEqual([
      ['> ', 1],
      ['  - ', 1.5],
    ])
  })

  it('draws a list of any length', () => {
    // Read whole: a new state is given what was read since the last.
    const state = note(`${'- a\n'.repeat(40_000)}‸`).update({}).state
    expect(previewDecorations(state).length).toBeGreaterThan(160_000)
  }, 30_000)

  it('goes less far in past six levels, so the words keep their room', () => {
    const deep = Array.from({ length: 10 }, (_, i) => `${'  '.repeat(i)}- level`).join('\n')
    const got = places(`${deep}\n\n‸`)
    expect(got.get(6)?.words).toBe(9)
    expect(got.get(7)?.words).toBeCloseTo(9.78)
    expect(got.get(10)?.words).toBeCloseTo(12.12)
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

  it('draws a mermaid fence as its diagram until the cursor enters it', () => {
    const isDrawn = (text: string) => drawn(text).some(([, what]) => what === 'DiagramWidget')
    const fence = '```mermaid\ngraph TD; A-->B;\n```'
    expect(drawn(`${fence}\n\n‸`)).toContainEqual([fence, 'DiagramWidget'])
    expect(drawn(`${fence}\n\n‸`).some(([, what]) => what === 'CodeHeadWidget')).toBe(false)
    expect(isDrawn('```mermaid\ngraph TD; A‸-->B;\n```')).toBe(false)
    expect(isDrawn('```Mermaid\ngraph TD; A-->B;\n```\n\n‸')).toBe(true)
    expect(isDrawn('```mermaids\ngraph TD; A-->B;\n```\n\n‸')).toBe(false)
    // Nothing to draw, and a list's own mark, which the block would hide.
    expect(isDrawn('```mermaid\n```\n\n‸')).toBe(false)
    expect(isDrawn('- ```mermaid\n  graph TD; A-->B;\n  ```\n\n‸')).toBe(false)
  })

  it('draws a diagram in a quote or a list from its own words', () => {
    const source = (text: string) =>
      previewDecorations(note(text)).flatMap((r) => {
        const { widget } = r.value.spec as { widget?: object }
        return widget instanceof DiagramWidget ? [widget.source] : []
      })
    expect(source('> ```mermaid\n> graph TD\n>   A-->B\n> ```\n\n‸')).toEqual(['graph TD\n  A-->B'])
    expect(source('- one\n\n  ```mermaid\n  graph TD\n    A-->B\n  ```\n\n‸')).toEqual([
      'graph TD\n  A-->B',
    ])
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

describe('a mention as one thing to the keys that delete', () => {
  const ID = '01a18f86-c7d2-7431-b071-f14f685fdd6f'
  const MENTIONS = [`[@Maya Lindqvist](ctws://member/${ID})`, `[@Mira Chen](ctws://person/${ID})`]
  type Key = typeof deleteCharBackward

  /** The text while it is written in, after each of `keys` in turn, the cursor at `‸`. */
  function after(text: string, ...keys: Key[]) {
    const at = text.indexOf('‸')
    let state = EditorState.create({
      doc: text.replace('‸', ''),
      selection: EditorSelection.cursor(at),
      extensions: [markdown({ base: markdownLanguage }), history(), livePreview],
    })
    ensureSyntaxTree(state, state.doc.length, 5000)
    state = state.update({ effects: focusMoved.of(true) }).state
    const target = {
      get state() {
        return state
      },
      dispatch: (tr: Transaction) => (state = tr.state),
    }
    for (const key of keys) key(target as unknown as Parameters<Key>[0])
    const { head } = state.selection.main
    return `${state.sliceDoc(0, head)}‸${state.sliceDoc(head)}`
  }
  const undone = undo as Key

  it.each(MENTIONS)('takes %s whole, at the edges of the text too', (at) => {
    expect(after(`Ask ${at}‸ now`, deleteCharBackward)).toBe('Ask ‸ now')
    expect(after(`Ask ‸${at} now`, deleteCharForward)).toBe('Ask ‸ now')
    expect(after(`${at}‸`, deleteCharBackward)).toBe('‸')
    expect(after(`‸${at}`, deleteCharForward)).toBe('‸')
    expect(after(`one\n${at}‸\ntwo`, deleteCharBackward)).toBe('one\n‸\ntwo')
    expect(after(`${at}${at}‸`, deleteCharBackward)).toBe(`${at}‸`)
  })

  it.each(MENTIONS)('takes %s as a word', (at) => {
    expect(after(`Ask ${at}‸`, deleteGroupBackward)).toBe('Ask ‸')
    expect(after(`Ask ${at} ‸now`, deleteGroupBackward)).toBe('Ask ‸now')
    expect(after(`Ask ${at}.‸`, deleteGroupBackward)).toBe('Ask ‸')
    expect(after(`Ask‸ ${at} now`, deleteGroupForward)).toBe('Ask‸ now')
  })

  it.each(MENTIONS)('has %s back with one Undo, and nothing else with it', (at) => {
    expect(after(`Ask ${at}!‸`, deleteCharBackward, deleteCharBackward, undone)).toBe(`Ask ${at}‸`)
    expect(after(`Ask ${at}‸`, deleteCharBackward, deleteCharBackward, undone)).toBe('Ask ‸')
  })

  /** The text after what is selected from the first `‸` to the second is deleted, or cut. */
  function without(text: string, ...keys: Key[]) {
    const [from, to] = [text.indexOf('‸'), text.lastIndexOf('‸') - 1]
    const select: Key = ({ state, dispatch }) => {
      dispatch(state.update({ selection: { anchor: from, head: to } }))
      return true
    }
    return after(`${text.replaceAll('‸', '')}‸`, select, ...keys)
  }
  const cut: Key = ({ state, dispatch }) => {
    dispatch(state.update({ changes: state.selection.main, userEvent: 'delete.cut' }))
    return true
  }

  it.each(MENTIONS)('takes %s whole with a selection that ends in it', (at) => {
    const halved = at.replace(' ', ' ‸')
    for (const key of [deleteCharBackward, deleteCharForward, cut]) {
      expect(without(`A‸sk ${halved} now`, key)).toBe('A‸ now')
      expect(without(`Ask ${halved} n‸ow`, key)).toBe('Ask ‸ow')
      // Its words alone, with the `@` and without it.
      expect(without(`Ask ${at.replace('[', '[‸').replace(']', '‸]')} now`, key)).toBe('Ask ‸ now')
      expect(without(`Ask ${at.replace('@', '@‸').replace(']', '‸]')} now`, key)).toBe('Ask ‸ now')
      expect(without(`Ask ${halved} n‸ow`, key, undone).replace('‸', '')).toBe(`Ask ${at} now`)
    }
  })

  it.each(MENTIONS)('leaves %s with a selection beside it, and its words with a part', (at) => {
    // The selection looks to start after the name, its marks unseen.
    expect(without(`${at.replace(']', '‸]')} now‸`, deleteCharBackward)).toBe(`${at}‸`)
    expect(without(`‸Ask ${at.replace('[', '[‸')}`, cut).replace('‸', '')).toBe(at)
    expect(without(at.replace('@', '@‸').replace(' ', '‸ '), cut)).toBe(at.replace(/@\w+/, '@‸'))
  })

  it('goes whole with its last letter, and takes the `\\` of a letter with it', () => {
    const named = (name: string) => `[@${name}](ctws://person/${ID})`
    expect(after(`Ask ${named('M‸')}`, deleteCharBackward)).toBe('Ask ‸')
    expect(after(`Ask ${named('‸M')}`, deleteCharForward)).toBe('Ask ‸')
    expect(after(named(String.raw`in \$‸ now`), deleteCharBackward)).toBe(named('in ‸ now'))
    expect(after(named(String.raw`\$‸`), deleteCharBackward)).toBe('‸')
  })

  it('leaves its words, and every other link, a letter at a time', () => {
    const [member] = MENTIONS as [string]
    expect(after(member.replace('Maya', 'Maya‸'), deleteCharBackward)).toBe(
      member.replace('Maya', 'May‸'),
    )
    const web = '[the site](https://example.com/a)'
    expect(after(`${web}‸`, deleteCharBackward)).toBe(`${web.slice(0, -1)}‸`)
    // In code, and in a table being written, all of it is shown.
    expect(after(`\`${member}‸\``, deleteCharBackward)).toBe(`\`${member.slice(0, -1)}‸\``)
    const row = (cell: string) => `| a |\n| - |\n| ${cell} |`
    expect(after(row(`${member}‸`), deleteCharBackward)).toBe(row(`${member.slice(0, -1)}‸`))
  })

  it('shows no `\\` of its name on the cursor’s line', () => {
    for (const kind of ['member', 'person'])
      expect(drawn(String.raw`To‸ [@Mira \$5](ctws://${kind}/${ID})`)).toContainEqual([
        '\\',
        'hidden',
      ])
  })
})
