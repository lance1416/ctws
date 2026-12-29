import { markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import { EditorSelection, EditorState } from '@codemirror/state'
import { type Decoration, EditorView } from '@codemirror/view'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { MentionContext } from '../notes/mention'
import NoteMarkdown from '../notes/NoteMarkdown'
import { linkAt } from './links'
import { previewDecorations } from './livePreview'
import { sourceView } from './sourceView'
import { MentionWidget, OpenLinkWidget, TableWidget } from './widgets'

/**
 * One link, read the same wherever it is: in the drawn editor, in a drawn table, in the source and
 * where a note is only read. What its words look like never decides where it goes.
 */

const stateOf = (doc: string, extensions: readonly unknown[] = []) => {
  const state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(doc.length),
    extensions: [markdown({ base: markdownLanguage }), extensions as never],
  })
  // Read through, however slow the machine; the next state has the tree.
  ensureSyntaxTree(state, state.doc.length, 5000)
  return state.update({}).state
}

/** Whether any of a set's marks has this class. */
const has = (marks: readonly { value: Decoration }[], cls: string) =>
  marks.some((r) => (r.value.spec as { class?: string }).class === cls)

/** What the drawn editor's buttons open, the mentions it draws, and if it looks like a link. */
function drawn(link: string) {
  const marks = previewDecorations(stateOf(`a ${link} b\n\nend`))
  const widgets = marks.map((r) => (r.value.spec as { widget?: unknown }).widget)
  return {
    linked: has(marks, 'cm-md-link'),
    opens: widgets.filter((w) => w instanceof OpenLinkWidget).map((w) => w.address),
    mentions: widgets.filter((w) => w instanceof MentionWidget).map((w) => w.words),
  }
}

/** A drawn table's cell: its words, and what its links open. */
function inTable(link: string) {
  const doc = `| A |\n| - |\n| a ${link} b |`
  const state = stateOf(doc)
  const table = syntaxTree(state).topNode.getChild('Table')!
  const parts = TableWidget.of(state, table, 0).rows[1]![0]!.parts
  return {
    words: parts.map((p) => p.words).join(''),
    opens: parts.flatMap((p) => (p.address === undefined ? [] : [p.address])),
  }
}

/** What Ctrl click and `gx` open on each character of it, and what the source has it look like. */
function inSource(link: string) {
  const state = stateOf(`a ${link} b`, sourceView)
  const each = Array.from(link, (_, i) => linkAt(state, 2 + i)?.address ?? null)
  let mention = false
  let linked = false
  for (const set of state.facet(EditorView.decorations))
    // The marks are a set; the line the cursor is on comes as a function, and needs a view.
    if (typeof set !== 'function')
      set.between(0, state.doc.length, (_from, _to, d) => {
        if (d.spec.class === 'cm-src-mention') mention = true
        if (d.spec.class === 'cm-src-link') linked = true
      })
  return { opens: [...new Set(each)], mention, linked }
}

/** Where a note is read: its links' addresses, and the mentions it draws. */
function read(link: string) {
  const html = renderToStaticMarkup(
    <MentionContext.Provider value={(m) => <b data-chip>{m.words}</b>}>
      <NoteMarkdown source={`a ${link} b`} />
    </MentionContext.Provider>,
  )
  return {
    opens: Array.from(html.matchAll(/<a href="([^"]*)"/g), (m) => m[1]!.replace(/&amp;/g, '&')),
    mentions: Array.from(html.matchAll(/<b data-chip="true">([^<]*)</g), (m) => m[1]!),
  }
}

const MIRA = 'ctws://person/01a18f86-c7d2-7431-b071-f14f685fdd6f'

describe('a link is the same link in the editor, a table, the source and where it is read', () => {
  it.each([
    ['[https://shown.com](https://real.com/x)', 'https://shown.com', 'https://real.com/x'],
    [
      '[see https://shown.com/a_b_c now](https://real.com/x)',
      'see https://shown.com/a_b_c now',
      'https://real.com/x',
    ],
    ['[www.shown.com](https://real.com/x)', 'www.shown.com', 'https://real.com/x'],
    ['[mira@shown.com](https://real.com/x)', 'mira@shown.com', 'https://real.com/x'],
    ['[a **www.shown.com** b](https://real.com/x)', 'a www.shown.com b', 'https://real.com/x'],
    ['<https://real.com/x>', 'https://real.com/x', 'https://real.com/x'],
    ['https://real.com/x', 'https://real.com/x', 'https://real.com/x'],
  ])('%s opens its own address', (link, words, address) => {
    expect(drawn(link).opens).toEqual([address])
    expect(inTable(link)).toEqual({ words: `a ${words} b`, opens: [address] })
    expect(inSource(link).opens).toEqual([address])
    expect(read(link).opens).toEqual([address])
  })

  it('an address given by name is the same as one of its own', () => {
    const link = '[see it][real]'
    const named = '\n\n[real]: https://real.com/x\n\n'
    const state = stateOf(`a ${link} b${named}| A |\n| - |\n| a ${link} b |\n\nend`)
    const marks = previewDecorations(state)
    const widgets = marks.map((r) => (r.value.spec as { widget?: unknown }).widget)
    const open = widgets.filter((w) => w instanceof OpenLinkWidget).map((w) => w.address)
    expect(open).toEqual(['https://real.com/x'])
    const cell = widgets.find((w) => w instanceof TableWidget)!.rows[1]![0]!
    expect(cell.parts).toEqual([
      { words: 'a ' },
      { words: 'see it', address: 'https://real.com/x' },
      { words: ' b' },
    ])
    expect(read(`${link} b${named}`).opens).toEqual(['https://real.com/x'])
    // With no such name it is as typed.
    expect(drawn(link)).toEqual({ opens: [], mentions: [], linked: false })
    expect(read(link).opens).toEqual([])
  })

  it.each([
    ['[https://ok.com](javascript:alert(1))', 'https://ok.com'],
    ['[www.ok.com](data:text/html,x)', 'www.ok.com'],
    ['[mira@ok.com](file:///etc/passwd)', 'mira@ok.com'],
    ['[see https://ok.com]()', 'see https://ok.com'],
    ['[Site](www.example.com)', 'Site'],
    ['[https://ok.com](www.example.com)', 'https://ok.com'],
    ['[Site](<file:///etc/a b>)', 'Site'],
  ])('%s opens nothing, whatever its words say, and is text', (link, words) => {
    expect(drawn(link)).toEqual({ opens: [], mentions: [], linked: false })
    expect(inTable(link)).toEqual({ words: `a ${words} b`, opens: [] })
    expect(inSource(link)).toEqual({ opens: [null], mention: false, linked: false })
    expect(read(link).opens).toEqual([])
  })

  it.each([
    ['snake_case_name', 'snake_case_name'],
    ['2 * 3 * 4', '2 * 3 * 4'],
    ['`a_b_c`', 'a_b_c'],
    ['**bold** _and_ ~~gone~~', 'bold and gone'],
    [String.raw`\*kept\* a \| b`, '*kept* a | b'],
    ['`a \\| b`', 'a | b'],
    ['one<br> two', 'one\ntwo'],
    ['![alt](https://ok.com/a.png)', 'alt'],
    [String.raw`[@Mira \[ext\]](${MIRA})`, '@Mira [ext]'],
  ])('a table says %s as it reads', (cell, words) => {
    expect(inTable(cell).words).toBe(`a ${words} b`)
  })

  it.each(['@Read https://ok.com/a', '@Ask www.ok.com', '@Mail mira@ok.com'])(
    'a mention called “%s” is a mention',
    (words) => {
      const link = `[${words}](${MIRA})`
      expect(drawn(link)).toEqual({ opens: [], mentions: [words], linked: false })
      expect(inTable(link)).toEqual({ words: `a ${words} b`, opens: [] })
      expect(inSource(link)).toEqual({ opens: [null], mention: true, linked: false })
      expect(read(link)).toEqual({ opens: [], mentions: [words] })
    },
  )

  it.each(['/notes/0199f1a2-0000-7000-8000-000000000001', '#there'])(
    'the app’s own %s is a link, which only the read view follows',
    (address) => {
      const link = `[here](${address})`
      expect(drawn(link)).toEqual({ opens: [], mentions: [], linked: true })
      expect(inSource(link)).toMatchObject({ opens: [null], linked: true })
      expect(read(link).opens).toEqual([address])
    },
  )

  it('an address in brackets that are no link is a link of its own', () => {
    const link = '[https://real.com/x]'
    expect(drawn(link).opens).toEqual(['https://real.com/x'])
    expect(inTable(link)).toEqual({
      words: 'a [https://real.com/x] b',
      opens: ['https://real.com/x'],
    })
    expect(inSource(link).opens).toEqual([null, 'https://real.com/x'])
    expect(read(link).opens).toEqual(['https://real.com/x'])
  })
})
