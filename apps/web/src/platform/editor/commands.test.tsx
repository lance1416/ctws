import { history, redo, undo } from '@codemirror/commands'
import { insertNewlineContinueMarkup, markdown, markdownLanguage } from '@codemirror/lang-markdown'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import {
  EditorSelection,
  EditorState,
  type StateCommand,
  type Transaction,
} from '@codemirror/state'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'
import NoteMarkdown from '../notes/NoteMarkdown'
import {
  leaveList,
  nextCell,
  readToCursor,
  toggleBold,
  toggleItalic,
  toggleLineMark,
} from './commands'

/** The text after a command, the cursor at `‸`. */
function run(text: string, mark: string): string {
  const at = text.indexOf('‸')
  let state = EditorState.create({
    doc: text.replace('‸', ''),
    selection: EditorSelection.cursor(at),
  })
  toggleLineMark(mark)({ state, dispatch: (tr: Transaction) => (state = tr.state) })
  const { head } = state.selection.main
  return `${state.sliceDoc(0, head)}‸${state.sliceDoc(head)}`
}

describe('the phone’s line buttons', () => {
  it('make the line a heading, a list item or a task, and take the mark off again', () => {
    expect(run('Plan‸', '## ')).toBe('## Plan‸')
    expect(run('## Pl‸an', '## ')).toBe('Pl‸an')
    expect(run('Call‸', '- [ ] ')).toBe('- [ ] Call‸')
    expect(run('- [x] Call‸', '- [ ] ')).toBe('Call‸')
  })

  it('leave the cursor after the mark on an empty line, and before the words', () => {
    expect(run('Shopping\n‸', '- ')).toBe('Shopping\n- ‸')
    expect(run('‸', '- [ ] ')).toBe('- [ ] ‸')
    expect(run('‸Plan', '## ')).toBe('## ‸Plan')
  })

  it('replace the mark a line had', () => {
    expect(run('- Ca‸ll', '- [ ] ')).toBe('- [ ] Ca‸ll')
    expect(run('- [x] Ca‸ll', '- ')).toBe('- Ca‸ll')
    expect(run('### Ca‸ll', '- ')).toBe('- Ca‸ll')
    expect(run('1. Ca‸ll', '- ')).toBe('- Ca‸ll')
    expect(run('2) [ ] Ca‸ll', '- ')).toBe('- Ca‸ll')
  })

  it('keep an indented item in its list; a heading has no indent', () => {
    expect(run('- a\n  - Ca‸ll', '- ')).toBe('- a\n  Ca‸ll')
    expect(run('- a\n  - Ca‸ll', '- [ ] ')).toBe('- a\n  - [ ] Ca‸ll')
    expect(run('- a\n  - Ca‸ll', '## ')).toBe('- a\n## Ca‸ll')
  })

  it('mark every line picked alike, and leave the empty ones between them', () => {
    const marked = (doc: string, mark: string) => {
      let state = EditorState.create({ doc, selection: { anchor: 0, head: doc.length } })
      toggleLineMark(mark)({ state, dispatch: (tr: Transaction) => (state = tr.state) })
      return state.doc.toString()
    }
    expect(marked('a\n\n- b', '- ')).toBe('- a\n\n- b')
    expect(marked('- a\n\n- b', '- ')).toBe('a\n\nb')
  })
})

/** The text after Enter, the cursor at `‸`; Ctrl Z is always as before, and redone the same. */
function enter(text: string): string {
  const at = text.indexOf('‸')
  const doc = text.replace('‸', '')
  let state = EditorState.create({
    doc,
    selection: EditorSelection.cursor(at),
    extensions: [markdown({ base: markdownLanguage }), history()],
  })
  ensureSyntaxTree(state, state.doc.length, 5000)
  state = state.update({}).state
  const target = { state, dispatch: (tr: Transaction) => (state = tr.state) }
  if (!leaveList(target)) insertNewlineContinueMarkup(target)
  const { head } = state.selection.main
  const after = `${state.sliceDoc(0, head)}‸${state.sliceDoc(head)}`
  undo({ state, dispatch: (tr) => (state = tr.state) })
  expect(state.doc.toString()).toBe(doc)
  redo({ state, dispatch: (tr) => (state = tr.state) })
  expect(state.doc.toString()).toBe(after.replace('‸', ''))
  expect(state.selection.main.head, `redone: ${after}`).toBe(head)
  return after
}

describe('Enter before the note is read as far as the cursor', () => {
  /** After Enter in a note of which a slow computer has read the start only. */
  const enterEarly = (doc: string, first: StateCommand[]) => {
    let clock = 0
    const slow = vi.spyOn(Date, 'now').mockImplementation(() => (clock += 1000))
    let state = EditorState.create({
      doc,
      selection: EditorSelection.cursor(doc.length),
      extensions: markdown({ base: markdownLanguage }),
    })
    slow.mockRestore()
    expect(syntaxTree(state).length).toBeLessThan(doc.length)
    for (const command of [...first, insertNewlineContinueMarkup])
      if (command({ state, dispatch: (tr) => (state = tr.state) })) break
    return state.doc.toString()
  }

  it('goes on with the list all the same', () => {
    const doc = 'one\n\ntwo\n\n- a\n  - b'
    expect(enterEarly(doc, [])).toBe(doc)
    expect(enterEarly(doc, [readToCursor, leaveList])).toBe(`${doc}\n  - `)
  })
})

describe('Enter on an empty item', () => {
  it('leaves the list, an empty line after it', () => {
    expect(enter('- one\n- two\n- ‸')).toBe('- one\n- two\n\n‸')
    expect(enter('- one\n- ‸')).toBe('- one\n\n‸')
    expect(enter('1. one\n2. two\n3. ‸')).toBe('1. one\n2. two\n\n‸')
    expect(enter('- [x] one\n- [ ] ‸')).toBe('- [x] one\n\n‸')
    expect(enter('- one\n  - two\n- ‸')).toBe('- one\n  - two\n\n‸')
    expect(enter('  - one\n  - ‸')).toBe('  - one\n\n‸')
  })

  it('stays in the quote the list is in', () => {
    expect(enter('> - one\n> - ‸')).toBe('> - one\n>\n> ‸')
    expect(enter('> > 1. one\n> > 2. ‸')).toBe('> > 1. one\n> >\n> > ‸')
    expect(enter('- a\n  > - one\n  > - ‸')).toBe('- a\n  > - one\n  >\n  > ‸')
  })

  it('has one empty line, not two, and none at the start', () => {
    expect(enter('- one\n\n- ‸')).toBe('- one\n\n‸')
    expect(enter('> - one\n>\n> - ‸')).toBe('> - one\n>\n> ‸')
    expect(enter('- ‸')).toBe('‸')
    expect(enter('- [ ] ‸')).toBe('‸')
    expect(enter('> - ‸')).toBe('> ‸')
    expect(enter('words\n> - ‸')).toBe('words\n> ‸')
    expect(enter('- one\n- ‸\n\nafter')).toBe('- one\n\n‸\n\nafter')
  })

  it('goes one level out of a list in a list', () => {
    expect(enter('- a\n  - b\n  - c\n  - ‸')).toBe('- a\n  - b\n  - c\n- ‸')
    expect(enter('- a\n  - b\n  - ‸')).toBe('- a\n  - b\n- ‸')
    expect(enter('1. a\n   - b\n   - ‸\n2. c')).toBe('1. a\n   - b\n2. ‸\n3. c')
  })

  it('in the middle of a list keeps what is after it apart, its numbers going on', () => {
    expect(enter('- a\n- ‸\n- c')).toBe('- a\n\n‸\n\n- c')
    expect(enter('1. a\n2. ‸\n3. c\n4. d')).toBe('1. a\n\n‸\n\n2. c\n3. d')
    expect(enter('1. a\n1. ‸\n1. c')).toBe('1. a\n\n‸\n\n1. c')
    expect(enter('> - a\n> - ‸\n> - c')).toBe('> - a\n>\n> ‸\n>\n> - c')
    expect(enter('- a\n- ‸\nwords')).toBe('- a\n\n‸\n\nwords')
  })

  it('is as it was for an item with words', () => {
    expect(enter('- one‸')).toBe('- one\n- ‸')
    expect(enter('- one\n- ‸two')).toBe('- one\n-\n- ‸two')
    expect(enter('- one\n- ‸\n  words')).toBe('- one\n\n- ‸\n  words')
  })

  it('has what is typed next out of the list where the note is read', () => {
    for (const text of ['- one\n- two\n- ‸', '1. one\n2. ‸\n3. two', '- [ ] one\n- [ ] ‸']) {
      const html = renderToStaticMarkup(
        <NoteMarkdown source={enter(text).replace('‸', 'A sentence')} />,
      )
      expect(html.replace(/<([uo])l[^]*?<\/\1l>/g, ''), text).toContain('A sentence')
    }
  })
})

/** The text after a command, what is selected between `‹` and `›`. */
function press(command: typeof toggleBold, text: string): string {
  const [from, to] = [text.indexOf('‹'), text.indexOf('›') - 1]
  let state = EditorState.create({
    doc: text.replace(/[‹›]/g, ''),
    selection: EditorSelection.range(from, to),
    extensions: [markdown({ base: markdownLanguage })],
  })
  command({ state, dispatch: (tr: Transaction) => (state = tr.state) })
  const { main } = state.selection
  return `${state.sliceDoc(0, main.from)}‹${state.sliceDoc(main.from, main.to)}›${state.sliceDoc(main.to)}`
}

describe('bold and italic', () => {
  it.each([
    ['a ‹word› b', 'a **‹word›** b'],
    ['a **‹word›** b', 'a ‹word› b'],
    ['a ‹**word**› b', 'a ‹word› b'],
    ['a ‹word › b', 'a **‹word›**  b'],
    ['*‹word›*', '***‹word›***'],
    ['***‹word›***', '*‹word›*'],
    ['a‹›b', 'a**‹›**b'],
    ['**‹›**', '‹›'],
    ['*‹›*', '***‹›***'],
    ['**one ‹two› three**', '**one** ‹two› **three**'],
    ['‹**one** and **two**›', '**‹one and two›**'],
    ['**one ‹two** three›', '**one ‹two three›**'],
    ['‹one\n\ntwo›', '**‹one**\n\n**two›**'],
    ['‹**one**\n\n**two**›', '‹one\n\ntwo›'],
    ['‹**one\ntwo**›', '‹one\ntwo›'],
    ['‹- one\n- [ ] two\n# three›', '- **‹one**\n- [ ] **two**\n# **three›**'],
    ['`a ‹b› c`', '`a ‹b› c`'],
  ])('bold: %j', (before, after) => expect(press(toggleBold, before)).toBe(after))

  it.each([
    ['a ‹word› b', 'a *‹word›* b'],
    ['**‹word›**', '***‹word›***'],
    ['‹**word**›', '***‹word›***'],
    ['***‹word›***', '**‹word›**'],
    ['a _‹word›_ b', 'a ‹word› b'],
    ['a ‹_word_› b', 'a ‹word› b'],
    ['**‹›**', '***‹›***'],
  ])('italic: %j', (before, after) => expect(press(toggleItalic, before)).toBe(after))
})

describe('Tab in a table', () => {
  it('goes to the next cell, past a bar in the words', () => {
    expect(press(nextCell, '| a‹› \\| b | c |')).toBe('| a \\| b | ‹›c |')
    expect(press(nextCell, '| a‹› | b |')).toBe('| a | ‹›b |')
  })
})
