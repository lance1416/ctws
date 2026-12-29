import { defaultKeymap, history, historyKeymap } from '@codemirror/commands'
import { insertNewlineContinueMarkupCommand } from '@codemirror/lang-markdown'
import { syntaxTree } from '@codemirror/language'
import { type ChangeSpec, EditorSelection, type StateCommand } from '@codemirror/state'
import { EditorView, type KeyBinding } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'

/**
 * Wraps each selection in `marker`, or takes it off where it is already there: Ctrl B is `**`,
 * Ctrl I `*`. An empty selection gets the pair with the cursor between.
 */
const toggleWrap =
  (marker: string): StateCommand =>
  ({ state, dispatch }) => {
    const n = marker.length
    const tr = state.changeByRange((range) => {
      const before = state.sliceDoc(range.from - n, range.from)
      const after = state.sliceDoc(range.to, range.to + n)
      if (before === marker && after === marker)
        return {
          changes: [
            { from: range.from - n, to: range.from },
            { from: range.to, to: range.to + n },
          ],
          range: EditorSelection.range(range.from - n, range.to - n),
        }
      return {
        changes: [
          { from: range.from, insert: marker },
          { from: range.to, insert: marker },
        ],
        range: EditorSelection.range(range.from + n, range.to + n),
      }
    })
    dispatch(state.update(tr, { userEvent: 'input.format' }))
    return true
  }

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

/** On a table's row, Tab goes to the start of the next cell, and from the last to the next row. */
const nextCell: StateCommand = ({ state, dispatch }) => {
  const head = state.selection.main.head
  const line = state.doc.lineAt(head)
  if (!/^\s*\|.*\|\s*$/.test(line.text)) return false
  const bar = line.text.indexOf('|', head - line.from)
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

/** A web address pasted over selected words makes them its link. */
export const pasteLink = EditorView.domEventHandlers({
  paste(event, view) {
    const text = event.clipboardData?.getData('text/plain').trim() ?? ''
    const { main: range, ranges } = view.state.selection
    if (ranges.length > 1 || range.empty || !/^https?:\/\/\S+$/.test(text)) return false
    const words = view.state.sliceDoc(range.from, range.to)
    if (words.includes('\n')) return false
    event.preventDefault()
    const insert = `[${words}](${text})`
    view.dispatch({
      changes: { from: range.from, to: range.to, insert },
      selection: EditorSelection.cursor(range.from + insert.length),
      userEvent: 'input.paste',
    })
    return true
  },
})

/**
 * The editor's keys. CodeMirror's own, less Shift-Mod-k (delete the line), which is the link key
 * here; Ctrl K is never bound, so it stays the app's search.
 */
export const editorKeys: readonly KeyBinding[] = [
  { key: 'Mod-b', run: toggleWrap('**') },
  { key: 'Mod-i', run: toggleWrap('*') },
  { key: 'Shift-Mod-k', run: insertLink },
  { key: 'Tab', run: nextCell },
  ...defaultKeymap.filter((b) => b.key !== 'Shift-Mod-k'),
  ...historyKeymap,
]

export { history }
