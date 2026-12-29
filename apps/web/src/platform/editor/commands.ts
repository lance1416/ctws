import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { asLinkWords } from '@ctws/core'
import { insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown'
import { ensureSyntaxTree, syntaxTree } from '@codemirror/language'
import {
  type ChangeSpec,
  EditorSelection,
  type EditorState,
  type StateCommand,
} from '@codemirror/state'
import { EditorView, type KeyBinding } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { mentionOf } from '../notes/mention'
import { inCode, linkAt, linkParts, openAddress } from './links'
import { mentionDisplay } from './widgets'

/** What starts a line and is no part of its words: a quote's marks, then the line's own. */
const LINE_START = /^\s*(?:>[ \t]?)*(?:#{1,6} |(?:[-*+]|\d{1,9}[.)]) +(?:\[[ xX]\] )?)?/
const MARKS = '*_~'

/** Bold's and italic's names in the tree, and the marks each is written with. */
type Emphasis = { node: 'StrongEmphasis' | 'Emphasis'; marker: '**' | '*' }

/**
 * What a selection is made of a line at a time, since marks do not reach from one paragraph into
 * another: its words, without the line's own mark, the spaces at their ends, or marks picked with
 * them. Code has none: a mark in it is only text.
 */
function wordsOf(state: EditorState, from: number, to: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = []
  for (let pos = from; pos <= to;) {
    const line = state.doc.lineAt(pos)
    pos = line.to + 1
    let start = Math.max(from, line.from + LINE_START.exec(line.text)![0].length)
    let end = Math.min(to, line.to)
    const inSelection = (at: number) => line.text[at - line.from] ?? ''
    while (start < end && /\s/.test(inSelection(start))) start++
    while (end > start && /\s/.test(inSelection(end - 1))) end--
    while (start < end && MARKS.includes(inSelection(start))) start++
    while (end > start && MARKS.includes(inSelection(end - 1))) end--
    if (start < end && !inCode(state, start)) out.push({ from: start, to: end })
  }
  return out
}

/** Whether nothing but spaces and marks is between two places. */
const bare = (state: EditorState, from: number, to: number) =>
  /^[\s*_~]*$/.test(state.sliceDoc(from, to))

/** The changes that make `words` bold or italic; its bold or italic, `around`, goes off them. */
function unwrap(
  state: EditorState,
  words: { from: number; to: number },
  around: SyntaxNode,
  marker: string,
): ChangeSpec[] {
  const [open, close] = [around.firstChild!, around.lastChild!]
  const changes: ChangeSpec[] = []
  // Only some of the words are picked: the rest keep it, their marks set against a letter.
  if (bare(state, open.to, words.from)) changes.push({ from: open.from, to: open.to })
  else {
    const rest = state.sliceDoc(open.to, words.from)
    changes.push({ from: open.to + rest.trimEnd().length, insert: marker })
  }
  if (bare(state, words.to, close.from)) changes.push({ from: close.from, to: close.to })
  else {
    const rest = state.sliceDoc(words.to, close.from)
    changes.push({ from: close.from - rest.trimStart().length, insert: marker })
  }
  return changes
}

/**
 * Makes each selection bold or italic, or takes that off where all of it is so already: Ctrl B is
 * `**`, Ctrl I `*`. An empty selection gets the pair with the cursor between.
 */
const toggleWrap =
  ({ node: name, marker }: Emphasis): StateCommand =>
  ({ state, dispatch }) => {
    const n = marker.length
    const tree = ensureSyntaxTree(state, state.selection.main.to, 100) ?? syntaxTree(state)
    const tr = state.changeByRange((range) => {
      if (range.empty) {
        const run = (text: string) => /^\**/.exec(text)![0].length
        const line = state.doc.lineAt(range.from)
        const at = range.from - line.from
        const before = run([...line.text.slice(0, at)].reverse().join(''))
        const around = Math.min(before, run(line.text.slice(at)))
        // One star is italic, two bold, three both.
        if (around === n || around === 3)
          return {
            changes: [
              { from: range.from - n, to: range.from },
              { from: range.to, to: range.to + n },
            ],
            range: EditorSelection.cursor(range.from - n),
          }
        return {
          changes: { from: range.from, insert: marker + marker },
          range: EditorSelection.cursor(range.from + n),
        }
      }
      const partOf = (words: { from: number; to: number }) => {
        const touching: SyntaxNode[] = []
        tree.iterate({
          from: words.from,
          to: words.to,
          enter: (at) => {
            if (at.name === name && at.to > words.from && at.from < words.to) touching.push(at.node)
          },
        })
        const around = touching.find(
          (at) => at.firstChild!.to <= words.from && at.lastChild!.from >= words.to,
        )
        return { words, touching, around }
      }
      const lines: ReturnType<typeof partOf>[] = []
      for (const words of wordsOf(state, range.from, range.to)) {
        const part = partOf(words)
        const over = lines.at(-1)
        // Marks that go on from the line above: the two are one.
        if (over?.touching.some((at) => at.to > words.from))
          lines.splice(-1, 1, partOf({ from: over.words.from, to: words.to }))
        else lines.push(part)
      }
      if (lines.length === 0) return { range }
      const off = lines.every((l) => l.around)
      const changes = state.changes(
        lines.flatMap(({ words, touching, around }): ChangeSpec[] => {
          if (off) return unwrap(state, words, around!, marker)
          if (around) return []
          // What is so in part becomes so as one, under one pair of marks.
          const from = Math.min(words.from, ...touching.map((at) => at.from))
          const to = Math.max(words.to, ...touching.map((at) => at.to))
          return [
            { from, insert: marker },
            ...touching.flatMap((at) =>
              [at.firstChild!, at.lastChild!].map((mark) => ({ from: mark.from, to: mark.to })),
            ),
            { from: to, insert: marker },
          ]
        }),
      )
      const [first, last] = [lines[0]!.words.from, lines.at(-1)!.words.to]
      return {
        changes,
        range: EditorSelection.range(changes.mapPos(first, 1), changes.mapPos(last, -1)),
      }
    })
    if (tr.changes.empty) return true
    dispatch(state.update(tr, { userEvent: 'input.format' }))
    return true
  }

/** For Mod-b and Mod-i. */
export const toggleBold = toggleWrap({ node: 'StrongEmphasis', marker: '**' })
export const toggleItalic = toggleWrap({ node: 'Emphasis', marker: '*' })

/**
 * Ctrl Shift K: the selection becomes a link's words, the cursor where the
 * address goes; with nothing selected, `[]()` with the cursor in the words.
 */
export const insertLink: StateCommand = ({ state, dispatch }) => {
  const tr = state.changeByRange((range) => {
    const words = state.sliceDoc(range.from, range.to)
    const insert = `[${words}]()`
    const cursor = words ? range.from + insert.length - 1 : range.from + 1
    return {
      changes: { from: range.from, to: range.to, insert },
      range: EditorSelection.cursor(cursor),
    }
  })
  dispatch(state.update(tr, { userEvent: 'input.format' }))
  return true
}

/** What starts a line as a heading, a task or a list item, after its indent: one replaces another. */
const LINE_MARK = /^(\s*)(#{1,6} |(?:[-*+]|\d{1,3}[.)]) (?:\[[ xX]\] )?)?/

/**
 * The phone's buttons over the keyboard: the lines the cursor is on become
 * headings, list items or tasks, their old mark replaced; pressed again, the mark comes off.
 * Empty lines among others stay empty, and the cursor stays with the words, after the mark.
 */
export const toggleLineMark =
  (mark: string): StateCommand =>
  ({ state, dispatch }) => {
    const numbers = new Set<number>()
    for (const r of state.selection.ranges)
      for (let n = state.doc.lineAt(r.from).number; n <= state.doc.lineAt(r.to).number; n++)
        numbers.add(n)
    const all = [...numbers].map((n) => state.doc.line(n))
    const written = all.filter((line) => line.text.trim() !== '')
    const lines = (written.length > 0 ? written : all).map((line) => {
      const [, indent = '', had = ''] = LINE_MARK.exec(line.text)!
      return { from: line.from, indent, had }
    })
    const heading = mark.startsWith('#')
    // A ticked task is a task too.
    const off = lines.every(({ had }) => had.replace(/\[[xX]\]/, '[ ]') === mark)
    const changes = state.changes(
      lines.map(({ from, indent, had }) => ({
        // A heading has no indent.
        from: heading ? from : from + indent.length,
        to: from + indent.length + had.length,
        insert: off ? '' : mark,
      })),
    )
    dispatch(
      state.update({
        changes,
        selection: state.selection.map(changes, 1),
        userEvent: 'input.format',
      }),
    )
    return true
  }

/**
 * Before a key that goes by the marks around the cursor: reads the text that far. In a long note,
 * or on a slow computer, it may not be read yet, and Enter in a list would start a plain line.
 * Leaves the key to the next command.
 */
export const readToCursor: StateCommand = ({ state, dispatch }) => {
  const tree = ensureSyntaxTree(state, state.selection.main.to, 100)
  if (tree && tree !== syntaxTree(state)) dispatch(state.update({}))
  return false
}

/** CodeMirror's own, less its second item, which it first sets apart from the one over it. */
const outOneLevel = insertNewlineContinueMarkupCommand({ nonTightLists: false })

/**
 * Enter on an empty item leaves its list: the mark goes, and an empty line is kept between the
 * list and what is typed next, which Markdown would join to the item over it. Text after it is
 * kept apart the same way, and the numbers go on without the item. In a list in another, it goes
 * one level out. Everywhere else Enter is CodeMirror's.
 */
export const leaveList: StateCommand = ({ state, dispatch }) => {
  const { main, ranges } = state.selection
  if (ranges.length > 1 || !main.empty) return false
  const { doc } = state
  const line = doc.lineAt(main.head)
  let item: SyntaxNode | null = syntaxTree(state).resolveInner(line.to, -1)
  while (item && item.name !== 'ListItem') item = item.parent
  const mark = item?.getChild('ListMark')
  if (!item || !mark || mark.from < line.from || item.to > line.to) return false
  // No words: spaces after the mark, or a task's box, and the cursor past them.
  const rest = /^[ \t]+(?:\[[ xX]\][ \t]+)?$/.exec(line.text.slice(mark.to - line.from))?.[0]
  if (!rest || main.head <= mark.to + rest.trimEnd().length) return false

  const list = item.parent!
  const around = list.parent!
  if (around.name === 'ListItem') return outOneLevel({ state, dispatch })

  /** What the line has before the list: a quote's marks. */
  const quotes = /^.*>[ \t]?/.exec(doc.sliceString(line.from, mark.from))?.[0] ?? ''
  const empty = quotes.replace(/[^>]/g, ' ').trimEnd()
  const hasWords = (n: number) => /[^\s>]/.test(doc.line(n).text)
  const before = around.from < line.from && hasWords(line.number - 1) ? empty + state.lineBreak : ''
  const from = before ? line.from : line.from + quotes.length
  const insert = before && before + quotes
  const changes: ChangeSpec[] = [{ from, to: line.to, insert }]
  // Put in at the next line, not at the cursor, which Redo would set after it.
  if (line.number < doc.lines && hasWords(line.number + 1))
    changes.push({ from: line.to + 1, insert: empty + state.lineBreak })
  if (list.name === 'OrderedList') {
    let number = parseInt(doc.sliceString(mark.from, mark.to), 10)
    for (let next = item.nextSibling; next; next = next.nextSibling) {
      const at = next.getChild('ListMark')
      const its = at && doc.sliceString(at.from, at.to - 1)
      // Numbers that do not count up are as someone wants them.
      if (!at || Number(its) !== number + 1) break
      changes.push({ from: at.from, to: at.to - 1, insert: String(number++) })
    }
  }
  dispatch(
    state.update({
      changes,
      selection: EditorSelection.cursor(from + insert.length),
      scrollIntoView: true,
      userEvent: 'input',
    }),
  )
  return true
}

/** Where a cell starts or ends from `at` on, or -1: a `\|` is a bar in its words. */
const nextBar = (text: string, at: number) => {
  const bar = text.slice(at).search(/(?<!\\)\|/)
  return bar === -1 ? -1 : at + bar
}

/** On a table's row, Tab goes to the start of the next cell, and from the last to the next row. */
export const nextCell: StateCommand = ({ state, dispatch }) => {
  const head = state.selection.main.head
  const line = state.doc.lineAt(head)
  if (!/^\s*\|.*\|\s*$/.test(line.text)) return false
  const bar = nextBar(line.text, head - line.from)
  let target: number | null = null
  // The next `|` that opens a cell on this line, else the next row's first cell.
  if (bar !== -1 && bar < line.text.trimEnd().length - 1) target = line.from + bar + 1
  else if (line.number < state.doc.lines) {
    let next = state.doc.line(line.number + 1)
    // Past the `---` row under the head.
    if (/^\s*\|?\s*:?-+/.test(next.text) && next.number < state.doc.lines)
      next = state.doc.line(next.number + 1)
    if (/^\s*\|/.test(next.text)) target = next.from + next.text.indexOf('|') + 1
  }
  if (target === null) return false
  const space = state.sliceDoc(target, target + 1) === ' ' ? 1 : 0
  dispatch(
    state.update({ selection: EditorSelection.cursor(target + space), scrollIntoView: true }),
  )
  return true
}

/** Whether each bracket of `text` that opens is closed, and none closes that was not opened. */
function paired(text: string, open: string, close: string): boolean {
  let depth = 0
  for (const c of text.replace(/\\./g, ''))
    if (c === open) depth++
    else if (c === close && --depth < 0) return false
  return depth === 0
}

/** `words` as a link to `address`, whatever brackets are in either. */
function linkText(words: string, address: string): string {
  const whole = !/[<>]/.test(address) && paired(address, '(', ')')
  const at = whole ? address : `<${address.replace(/</g, '%3C').replace(/>/g, '%3E')}>`
  return `[${paired(words, '[', ']') ? words : asLinkWords(words)}](${at})`
}

/** Whether any of the text from `from` to `to` is a link's, a picture's, or an address. */
function hasLink(state: EditorState, from: number, to: number): boolean {
  let found = false
  syntaxTree(state).iterate({
    from,
    to,
    enter: (at) => {
      if (at.from < to && at.to > from && /^(?:Link|Image|Autolink|URL)$/.test(at.name))
        found = true
    },
  })
  return found
}

/**
 * A web address pasted over selected words makes them its link. Over an address, a link or code it
 * takes their place, as any text does.
 */
export const pasteLink = EditorView.domEventHandlers({
  paste(event, view) {
    const { state } = view
    const text = event.clipboardData?.getData('text/plain').trim() ?? ''
    const { main: range, ranges } = state.selection
    if (ranges.length > 1 || range.empty || !WEB.test(text)) return false
    const picked = state.sliceDoc(range.from, range.to)
    const words = picked.trim()
    if (!words || words.includes('\n') || WEB.test(words)) return false
    if (inCode(state, range.from) || hasLink(state, range.from, range.to)) return false
    event.preventDefault()
    // A space picked with the words stays outside.
    const from = range.from + picked.indexOf(words)
    const insert = linkText(words, text.replace(/^www\./i, 'https://$&'))
    view.dispatch({
      changes: { from, to: from + words.length, insert },
      selection: EditorSelection.cursor(from + insert.length),
      userEvent: 'input.paste',
    })
    return true
  },
})

/**
 * Opens the link or the mention the cursor is on, or just after: a link in a new tab, a mention as
 * a press on its chip does. False on neither.
 */
export function openAtCursor(view: EditorView): boolean {
  const { state } = view
  const { head } = state.selection.main
  const mention = mentionAt(state, head) ?? mentionAt(state, head - 1)
  const display = state.facet(mentionDisplay)
  if (mention && display) {
    display.open(mention.type, mention.id)
    return true
  }
  const link = linkAt(state, head) ?? linkAt(state, head - 1)
  if (!link) return false
  openAddress(link.address)
  return true
}

/** The mention the character at `pos` is in. */
function mentionAt(state: EditorState, pos: number) {
  if (pos < 0) return null
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    const url = linkParts(n)?.url
    if (url) return mentionOf(state.sliceDoc(url.from, url.to))
  }
  return null
}

const WEB = /^(?:https?:\/\/|www\.|mailto:)\S+$/i

/**
 * The editor's keys. CodeMirror's own, less Shift-Mod-k (delete the line), which is the link key
 * here; Ctrl K is never bound, so it stays the app's search.
 */
export const editorKeys: readonly KeyBinding[] = [
  { key: 'Mod-b', run: toggleBold },
  { key: 'Mod-i', run: toggleItalic },
  { key: 'Shift-Mod-k', run: insertLink },
  { key: 'Alt-Enter', run: openAtCursor },
  { key: 'Tab', run: nextCell },
  ...defaultKeymap.filter((b) => b.key !== 'Shift-Mod-k'),
  ...historyKeymap,
]

export { history }
