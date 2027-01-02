import type { ObjectType } from '@ctws/contracts'
import { type EditorState, Facet } from '@codemirror/state'
import { type EditorView, WidgetType } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { FORMULA } from '../notes/formula'
import { OPEN_ARROW } from '../notes/openArrow'
import type { Drawing } from '../notes/drawDiagram'
import { isLetter } from '../notes/webAddress'
import { onSchemeChange } from '../ui/theme'
import { linkOf, linkParts, pressLink, releaseLink } from './links'

/**
 * How a mention is drawn and what a press on it does, given by whoever puts the editor on a page
 * (the shell knows each kind's mark and the inspector; the editor does not). Without one, a
 * mention is its words.
 */
export type MentionDisplay = {
  /** The chip, which opens what it names when pressed. `line`: the words it tags with its task. */
  draw: (type: ObjectType, id: string, words: string, line?: string) => HTMLElement
  /** A chip the editor has taken down. */
  release: (el: HTMLElement) => void
  /** Opens what a mention names, as a press on its chip does. */
  open: (type: ObjectType, id: string) => void
}
export const mentionDisplay = Facet.define<MentionDisplay, MentionDisplay | null>({
  combine: (values) => values[0] ?? null,
})

/** Stops a press from moving the cursor onto what was pressed. */
const keepCursor = (el: HTMLElement) => el.addEventListener('mousedown', (e) => e.preventDefault())

/** `- [ ]` drawn as the box it is; a press ticks or unticks it where it is in the text. */
export class CheckboxWidget extends WidgetType {
  constructor(
    readonly done: boolean,
    /** The line's words, which name it. */
    readonly words: string,
  ) {
    super()
  }
  override eq(other: CheckboxWidget) {
    return other.done === this.done && other.words === this.words
  }
  toDOM(view: EditorView) {
    const box = document.createElement('input')
    box.type = 'checkbox'
    box.checked = this.done
    box.className = 'cm-md-task'
    box.setAttribute('aria-label', this.words || 'Task')
    keepCursor(box)
    box.addEventListener('click', (e) => {
      e.preventDefault()
      const line = view.state.doc.lineAt(view.posAtDOM(box))
      const at = /\[( |x|X)\]/.exec(line.text)
      if (!at) return
      const pos = line.from + at.index + 1
      view.dispatch({ changes: { from: pos, to: pos + 1, insert: this.done ? ' ' : 'x' } })
    })
    return box
  }
  override ignoreEvent() {
    return true
  }
}

/** A bullet where `-` is. */
export class BulletWidget extends WidgetType {
  override eq() {
    return true
  }
  toDOM() {
    const dot = document.createElement('span')
    dot.className = 'cm-md-bullet'
    dot.textContent = '•'
    return dot
  }
}

/** `<br>` as the line it breaks. */
export class BreakWidget extends WidgetType {
  override eq() {
    return true
  }
  override get lineBreaks() {
    return 1
  }
  toDOM() {
    return document.createElement('br')
  }
}

/** `---` as the rule it is. */
export class RuleWidget extends WidgetType {
  override eq() {
    return true
  }
  toDOM() {
    const hr = document.createElement('span')
    hr.className = 'cm-md-rule'
    return hr
  }
}

/** What stands for an address cut short. */
export class EllipsisWidget extends WidgetType {
  override eq() {
    return true
  }
  toDOM() {
    const s = document.createElement('span')
    s.className = 'cm-md-mark'
    s.textContent = '…'
    return s
  }
}

/** The arrow after a link, drawn without React as every widget is. */
function openArrow(): SVGElement {
  const ns = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(ns, 'svg')
  for (const [name, value] of Object.entries({
    viewBox: '0 0 24 24',
    fill: 'none',
    stroke: 'currentColor',
    'stroke-width': String(OPEN_ARROW.strokeWidth),
    'stroke-linecap': 'round',
    'stroke-linejoin': 'round',
    'aria-hidden': 'true',
  }))
    svg.setAttribute(name, value)
  for (const d of OPEN_ARROW.paths)
    svg.appendChild(document.createElementNS(ns, 'path')).setAttribute('d', d)
  return svg
}

/** The arrow that opens `address`, a link itself. Not a stop of Tab, which leaves the editor. */
function openLink(address: string): HTMLAnchorElement {
  const open = document.createElement('a')
  open.className = 'note-open cm-md-open'
  open.href = address
  if (!isLetter(address)) open.target = '_blank'
  open.rel = 'noopener noreferrer'
  open.tabIndex = -1
  open.draggable = false
  const where = address.replace(/^(?:https?:\/\/|mailto:)/, '').replace(/^([^/?#]+)\/$/, '$1')
  open.title = isLetter(address) ? `Email ${where}` : `Open ${where} in a new tab`
  open.setAttribute('aria-label', open.title)
  open.append(openArrow())
  keepCursor(open)
  return open
}

/**
 * After a link, what opens it with a plain press, a finger's too. Beside the text and no part of
 * it: the cursor passes it by, and it is not copied.
 */
export class OpenLinkWidget extends WidgetType {
  constructor(
    readonly address: string,
    /** Whether the letter before it has its room. */
    readonly held: boolean,
  ) {
    super()
  }
  override eq(other: OpenLinkWidget) {
    return other.address === this.address && other.held === this.held
  }
  toDOM() {
    const open = openLink(this.address)
    open.classList.toggle('cm-md-open-held', this.held)
    return open
  }
  override ignoreEvent() {
    return true
  }
}

/**
 * KaTeX, fetched the first time a formula is drawn: a note with no maths never loads it.
 */
let katexLoaded: Promise<typeof import('katex').default> | null = null
const loadKatex = () =>
  (katexLoaded ??= Promise.all([import('katex'), import('katex/dist/katex.min.css')]).then(
    ([k]) => k.default,
  ))

/** A formula drawn by KaTeX, inline or on its own lines; never trusted with HTML or links. */
export class MathWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly display: boolean,
  ) {
    super()
  }
  override eq(other: MathWidget) {
    return other.source === this.source && other.display === this.display
  }
  toDOM() {
    const el = document.createElement(this.display ? 'div' : 'span')
    el.className = this.display ? 'cm-md-math-block' : 'cm-md-math'
    // Its source until KaTeX has arrived: the words are there, just not drawn yet.
    el.textContent = this.source
    void loadKatex().then((katex) =>
      katex.render(this.source, el, {
        throwOnError: false,
        displayMode: this.display,
        ...FORMULA,
      }),
    )
    return el
  }
}

/** What draws a diagram, fetched (and mermaid with it) the first time a note has one. */
type Diagrams = typeof import('../notes/drawDiagram')
let diagrams: Diagrams | null = null
const loadDiagrams = async () => (diagrams ??= await import('../notes/drawDiagram'))

/** What a diagram taken down has to stop. */
const stops = new WeakMap<HTMLElement, () => void>()

/**
 * A mermaid fence drawn as its diagram: its source until that is ready, and with what is wrong when
 * it cannot be. A press on it puts the cursor in the source.
 */
export class DiagramWidget extends WidgetType {
  constructor(readonly source: string) {
    super()
  }
  override eq(other: DiagramWidget) {
    return other.source === this.source
  }
  override get estimatedHeight() {
    return diagrams?.drawnBefore(this.source)?.height ?? -1
  }
  toDOM(view: EditorView) {
    const box = document.createElement('div')
    box.className = 'cm-md-diagram'
    const source = document.createElement('div')
    source.className = 'cm-md-diagram-source'
    const drawing = document.createElement('div')
    const says = document.createElement('p')
    says.className = 'cm-md-diagram-fault'
    box.append(source, drawing, says)

    const show = (state: 'drawing' | 'ready' | 'failed') => {
      box.dataset.noteDiagram = state
      source.hidden = state === 'ready'
      source.textContent = state === 'ready' ? '' : this.source
      drawing.hidden = state !== 'ready'
      says.hidden = state !== 'failed'
    }
    const place = (by: Diagrams, made: Drawing) => {
      show('ready')
      by.placeDiagram(drawing, made)
      made.height = box.offsetHeight
      view.requestMeasure()
    }
    let turn = 0
    const draw = async () => {
      const mine = ++turn
      try {
        const by = await loadDiagrams()
        const made = await by.drawDiagram(this.source)
        if (mine === turn) place(by, made)
      } catch (err) {
        if (mine !== turn) return
        says.textContent = diagrams?.diagramFault(err) ?? 'Couldn’t draw the diagram'
        show('failed')
        view.requestMeasure()
      }
    }

    show('drawing')
    const by = diagrams
    const before = by?.drawnBefore(this.source)
    // Drawn before: in place before the page is painted, but not until the box is in the document,
    // where its styles can be narrowed to it.
    if (by && before)
      queueMicrotask(() => {
        if (turn === 0 && box.isConnected) place(by, before)
        else if (turn === 0) void draw()
      })
    else void draw()

    const off = onSchemeChange(() => void draw())
    stops.set(box, () => {
      turn = -1
      off()
    })
    box.addEventListener('mousedown', (e) => {
      // The bar a wide one is moved by is no press on it.
      const onBar = e.target === drawing && e.offsetY > drawing.clientHeight
      if (e.button !== 0 || onBar) return
      e.preventDefault()
      const { doc } = view.state
      const fence = doc.lineAt(view.posAtDOM(box))
      view.dispatch({ selection: { anchor: Math.min(fence.to + 1, doc.length) } })
      view.focus()
    })
    return box
  }
  override destroy(box: HTMLElement) {
    stops.get(box)?.()
  }
  override ignoreEvent() {
    return true
  }
}

/** A mention as a chip, drawn by the page's `mentionDisplay`, which opens what it names. */
export class MentionWidget extends WidgetType {
  constructor(
    readonly type: ObjectType,
    readonly id: string,
    readonly words: string,
    readonly line?: string,
  ) {
    super()
  }
  override eq(other: MentionWidget) {
    return other.id === this.id && other.words === this.words && other.line === this.line
  }
  toDOM(view: EditorView) {
    const display = view.state.facet(mentionDisplay)
    // `@Mira Chen`, as the link's words are and the reader's chip takes them.
    const chip =
      display?.draw(this.type, this.id, this.words, this.line) ?? document.createElement('span')
    if (!display) chip.textContent = this.words
    chip.classList.add('cm-md-chip')
    chip.dataset.mention = `${this.type}:${this.id}`
    keepCursor(chip)
    if (display) released.set(chip, display.release)
    return chip
  }
  override destroy(dom: HTMLElement) {
    released.get(dom)?.(dom)
  }
  override ignoreEvent() {
    // A press is the chip's own: it opens what it names.
    return true
  }
}

/** Who to tell when a chip goes. */
const released = new WeakMap<HTMLElement, (el: HTMLElement) => void>()

/** A fence's head: its language, and Copy for the code under it. */
export class CodeHeadWidget extends WidgetType {
  constructor(
    readonly lang: string,
    readonly code: string,
  ) {
    super()
  }
  override eq(other: CodeHeadWidget) {
    return other.lang === this.lang && other.code === this.code
  }
  toDOM() {
    const head = document.createElement('span')
    head.className = 'cm-md-codehead'
    const lang = document.createElement('span')
    lang.textContent = this.lang
    const copy = document.createElement('button')
    copy.type = 'button'
    copy.textContent = 'Copy'
    copy.className = 'cm-md-copy'
    keepCursor(copy)
    copy.addEventListener('click', () => {
      void navigator.clipboard?.writeText(this.code).then(() => {
        copy.textContent = 'Copied'
        setTimeout(() => (copy.textContent = 'Copy'), 1500)
      })
    })
    head.append(lang, copy)
    return head
  }
  override ignoreEvent(e: Event) {
    // The button is the head's; a press anywhere else enters the block to edit it.
    return (e.target as HTMLElement | null)?.closest('button') !== null
  }
}

/** Marks that are not words: bold's, italic's, code's, struck out's. */
const MARK = /^(?:EmphasisMark|CodeMark|StrikethroughMark)$/

/** A cell's words from `from` to `to` as they read: the marks around them gone, `<br>` a line. */
function cellWords(state: EditorState, cell: SyntaxNode, from: number, to: number): string {
  let words = ''
  let done = from
  const take = (at: { from: number; to: number }, instead: string) => {
    words += state.sliceDoc(done, at.from).replace(/\\\|/g, '|') + instead
    done = at.to
  }
  cell.cursor().iterate((n) => {
    if (n.from < done || n.to > to) return
    if (MARK.test(n.name)) take(n, '')
    // The character a `\` keeps from being a mark.
    else if (n.name === 'Escape') take(n, state.sliceDoc(n.from + 1, n.to))
    else if (n.name === 'HTMLTag' && /^<br\s*\/?>$/i.test(state.sliceDoc(n.from, n.to)))
      take(n, '\n')
    else if (n.name === 'Image' || n.name === 'Link') {
      // Its words, with or without an address; words in brackets and no more are left as they are.
      const [open, close, round] = n.node.getChildren('LinkMark')
      if (open && close && round) take(n, cellWords(state, n.node, open.to, close.from))
    }
  })
  take({ from: to, to }, '')
  return words.replace(/[ \t]*\n[ \t]*/g, '\n')
}

/** Part of a cell's words: plain, or a link's with the address it opens. */
type CellPart = { words: string; address?: string }

/** A cell: its words as they read, and where its text starts, counted from the table's start. */
type Cell = { parts: readonly CellPart[]; at: number }

function cellParts(state: EditorState, cell: SyntaxNode): CellPart[] {
  const parts: CellPart[] = []
  let done = cell.from
  const plain = (to: number) => {
    const words = cellWords(state, cell, done, to)
    if (words) parts.push({ words })
  }
  cell.cursor().iterate((n) => {
    // A picture's address is not a link of its own.
    if (n.node.parent?.name === 'Image') return
    const link = linkOf(state, n.node)
    const own = linkParts(n.node)
    if (own && (own.url || link)) {
      // Its words, whether or not its address opens anything.
      plain(n.from)
      const words = cellWords(state, n.node, own.open.to, own.close.from)
      parts.push(link ? { words, address: link.address } : { words })
      done = n.to
    } else if (link) {
      plain(link.from)
      // An address on its own is its words, whatever marks its letters look like.
      const [open, close] = n.node.getChildren('LinkMark')
      const [from, to] = open && close ? [open.to, close.from] : [link.from, link.to]
      parts.push({ words: state.sliceDoc(from, to), address: link.address })
      done = link.to
    }
    if (own || link) return false
  })
  plain(cell.to)
  return parts
}

/**
 * A table drawn as its grid, its figures lined up. A press on a cell puts the cursor at that
 * cell's text, which shows the table's source.
 */
export class TableWidget extends WidgetType {
  constructor(readonly rows: readonly (readonly Cell[])[]) {
    super()
  }
  static of(state: EditorState, node: SyntaxNode, from: number): TableWidget {
    const rows: Cell[][] = []
    for (let row = node.firstChild; row; row = row.nextSibling) {
      if (row.name !== 'TableHeader' && row.name !== 'TableRow') continue
      rows.push(
        row.getChildren('TableCell').map((c) => ({
          parts: cellParts(state, c),
          at: c.from - from,
        })),
      )
    }
    return new TableWidget(rows)
  }
  override eq(other: TableWidget) {
    return JSON.stringify(other.rows) === JSON.stringify(this.rows)
  }
  toDOM(view: EditorView) {
    const box = document.createElement('div')
    box.className = 'cm-md-tablebox'
    const table = box.appendChild(document.createElement('table'))
    table.className = 'cm-md-table'
    this.rows.forEach((cells, i) => {
      const tr = document.createElement('tr')
      for (const { parts, at } of cells) {
        const cell = document.createElement(i === 0 ? 'th' : 'td')
        for (const { words, address } of parts) {
          if (address === undefined) {
            cell.append(words)
            continue
          }
          const link = document.createElement('span')
          link.className = 'cm-md-link'
          link.textContent = words
          link.dataset.address = address
          link.addEventListener('click', releaseLink)
          cell.append(link, openLink(address))
        }
        cell.addEventListener('mousedown', (e) => {
          e.preventDefault()
          // A press that opens a link leaves the cursor where it is.
          const on = e.target as HTMLElement
          const link = on.closest<HTMLElement>('.cm-md-link')
          if (pressLink(e, link?.dataset.address) || on.closest('.cm-md-open')) return
          view.dispatch({ selection: { anchor: view.posAtDOM(box) + at } })
          view.focus()
        })
        tr.append(cell)
      }
      table.append(tr)
    })
    return box
  }
  override ignoreEvent() {
    // A press is the cells' own: each takes the cursor to its words.
    return true
  }
}
