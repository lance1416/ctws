import { syntaxTree } from '@codemirror/language'
import {
  type EditorState,
  findClusterBreak,
  Prec,
  type Range,
  RangeSet,
  StateEffect,
  StateField,
} from '@codemirror/state'
import { Decoration, type DecorationSet, EditorView, keymap } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { fromLinkWords, headingWords, memberIn, untagged } from '@ctws/core'
import { mentionOf, taggedLine } from '../notes/mention'
import { drawnFrom, LEAD, ListIndent, pastSpace } from './listIndent'
import { headingStep } from './outline'
import { isFollowed, linkOf, linkParts } from './links'
import {
  BreakWidget,
  BulletWidget,
  CheckboxWidget,
  CodeHeadWidget,
  DiagramWidget,
  EllipsisWidget,
  MathWidget,
  MentionWidget,
  OpenLinkWidget,
  RuleWidget,
  TableWidget,
} from './widgets'
import { BLOCK_MATH, INLINE_MATH } from './literal'
import { wholeMention } from './wholeMention'

/**
 * Markdown drawn as it will read, except where the cursor is: on the lines the selection touches
 * every mark shows, and a table, a fenced block, a diagram or a formula shows its whole source once the cursor
 * is anywhere in it. The text itself never changes size, so nothing jumps as the cursor moves.
 *
 * Built from the document and the selection alone (`previewDecorations`), so what is hidden where
 * can be checked without a browser. A state field, not a view plugin: a table or a formula drawn
 * in place of whole lines is a block, and only state may hold those.
 */

/** `<br>`, as a note is read: with attributes it is HTML like any other, and no break. */
const BR = /<br\s*\/?>/gi

const hide = Decoration.replace({})
const mark = Decoration.mark({ class: 'cm-md-mark' })
const style = (cls: string) => Decoration.mark({ class: cls })
const line = (cls: string) => Decoration.line({ class: cls })
/** The last letter before marks that are hidden, with them and what closes the sentence. */
const TAIL = Decoration.mark({ class: 'cm-md-tail' })
/** What is never first on a row. */
const CLOSES = /^[*_~`]*[.,:;!?…%)\]}»”’"'。，、；：！？）】》」』〉]+/
/** Inline code, in a box; the two parts of one that a tail starts in, which make one box. */
const CODE = style('cm-md-code')
const CODE_HEAD = style('cm-md-code cm-md-code-head')
const CODE_END = style('cm-md-code cm-md-code-end')
const LINK_END = Decoration.mark({ class: 'cm-md-link-end', inclusiveEnd: true })

/**
 * Whether the editor has the focus. Only then is the cursor's line source: a note opened, or left
 * for the title, reads whole, though its cursor still sits where it was. A state built without it
 * (a test's) is written in.
 */
export const focusMoved = StateEffect.define<boolean>()
const writing = StateField.define<boolean>({
  create: () => false,
  update: (was, tr) => tr.effects.reduce((on, e) => (e.is(focusMoved) ? e.value : on), was),
})
const isWriting = (state: EditorState) => state.field(writing, false) ?? true

/** The lines (by number) the selection touches, while writing: their marks show. */
function activeLines(state: EditorState): Set<number> {
  const lines = new Set<number>()
  for (const r of state.selection.ranges) {
    const from = state.doc.lineAt(r.from).number
    const to = state.doc.lineAt(r.to).number
    for (let n = from; n <= to; n++) lines.add(n)
  }
  return lines
}

/** Whether the selection is anywhere from `from` to `to`, ends included: a block shows its source. */
type Touches = (from: number, to: number) => boolean

type Span = { from: number; to: number }

/** `within`: only what is drawn there, whole blocks of it; the whole text when left out. */
export function previewDecorations(
  state: EditorState,
  within: Span = { from: 0, to: state.doc.length },
  /** Whether the selection shows the source where it is. */
  written = isWriting(state),
): Range<Decoration>[] {
  const out: Range<Decoration>[] = []
  const touches: Touches = (from, to) =>
    written && state.selection.ranges.some((r) => r.to >= from && r.from <= to)
  const active = new Set(
    (written ? [...activeLines(state)] : []).filter((n) => {
      const { from } = state.doc.line(n)
      return from >= within.from && from <= within.to
    }),
  )
  const isActive = (pos: number) => active.has(state.doc.lineAt(pos).number)
  const doc = state.doc
  // Ranges already drawn as a block: nothing inside them is decorated again.
  const blocks: { from: number; to: number }[] = []
  const inBlock = (pos: number) => blocks.some((b) => pos >= b.from && pos <= b.to)
  // The cursor's own line, on its hover ground. Only a bare cursor's: a line's ground is drawn over
  // the selection, which is behind the text, and would hide what is selected, vim's VISUAL among
  // them.
  if (state.selection.ranges.every((r) => r.empty))
    for (const n of active) out.push(line('cm-md-active').range(doc.line(n).from))

  // Maths blocks first: a `$$` paragraph is a paragraph to Markdown, and would be decorated as one.
  syntaxTree(state).iterate({
    ...within,
    enter: (n) => {
      if (n.name !== 'Paragraph') return
      const text = doc.sliceString(n.from, n.to)
      const m = BLOCK_MATH.exec(text)
      if (!m) return false
      blocks.push({ from: n.from, to: n.to })
      if (!touches(n.from, n.to))
        out.push(
          Decoration.replace({ widget: new MathWidget(m[1]!.trim(), true), block: true }).range(
            n.from,
            n.to,
          ),
        )
      else for (const l of linesOf(state, n.from, n.to)) out.push(line('cm-md-source').range(l))
      return false
    },
  })

  const lists = new ListIndent(state)
  syntaxTree(state).iterate({
    ...within,
    leave: (n) => lists.leave(n),
    enter: (n) => {
      if (inBlock(n.from)) return false
      lists.enter(n)
      switch (n.name) {
        case 'ATXHeading1':
        case 'ATXHeading2':
        case 'ATXHeading3':
        case 'ATXHeading4':
        case 'ATXHeading5':
        case 'ATXHeading6':
          // One line of a text box to a reader, but for its role and level.
          out.push(
            Decoration.line({
              class: `cm-md-h${headingStep(n.name)}`,
              attributes: { role: 'heading', 'aria-level': n.name.slice(-1) },
            }).range(doc.lineAt(n.from).from),
          )
          return
        case 'HeaderMark': {
          // The space after `##` goes with it, so the heading starts at the margin.
          const to = Math.min(n.to + 1, doc.lineAt(n.from).to)
          out.push((isActive(n.from) ? mark : hide).range(n.from, isActive(n.from) ? n.to : to))
          return
        }
        case 'Emphasis':
          out.push(style('cm-md-em').range(n.from, n.to))
          return
        case 'StrongEmphasis':
          out.push(style('cm-md-strong').range(n.from, n.to))
          return
        case 'Strikethrough':
          out.push(style('cm-md-del').range(n.from, n.to))
          return
        case 'InlineCode':
          out.push(CODE.range(n.from, n.to))
          return
        case 'EmphasisMark':
        case 'StrikethroughMark':
        case 'CodeMark':
          // A fence's backticks are the block's, below.
          if (n.node.parent?.name === 'FencedCode') return
          out.push((isActive(n.from) ? mark : hide).range(n.from, n.to))
          if (!isActive(n.from) && n.node.nextSibling === null) tail(state, n.from, n.to, out)
          return
        case 'Link':
          // Brackets that are no link are text, and an address in them is a link of its own.
          return link(state, n.node, isActive(n.from), touches, out) ? false : undefined
        case 'Autolink':
        case 'URL':
          address(state, n.node, isActive(n.from), out)
          return false
        case 'HTMLTag':
        case 'HTMLBlock':
          breaks(state, n.from, n.to, isActive, out)
          return
        case 'Task':
          return
        case 'ListMark': {
          const item = n.node.parent
          const task = item?.getChild('Task')
          const marker = task?.getChild('TaskMarker')
          if (marker) {
            const done = /x/i.test(doc.sliceString(marker.from, marker.to))
            const lineFrom = doc.lineAt(n.from).from
            if (done) out.push(line('cm-md-done').range(lineFrom))
            // `- [ ]`: the mark and the box are the box.
            if (!isActive(n.from))
              out.push(
                Decoration.replace({
                  widget: new CheckboxWidget(
                    done,
                    headingWords(untagged(doc.sliceString(marker.to, doc.lineAt(marker.to).to))),
                  ),
                }).range(n.from, marker.to),
              )
            return
          }
          if (!isActive(n.from) && item?.parent?.name !== 'OrderedList')
            out.push(Decoration.replace({ widget: new BulletWidget() }).range(n.from, n.to))
          return
        }
        case 'Blockquote':
          for (const l of linesOf(state, n.from, n.to)) out.push(line('cm-md-quote').range(l))
          return
        case 'QuoteMark':
          if (!isActive(n.from)) out.push(hide.range(n.from, pastSpace(state, n.to)))
          return
        case 'HorizontalRule':
          if (!isActive(n.from))
            out.push(Decoration.replace({ widget: new RuleWidget() }).range(n.from, n.to))
          else out.push(mark.range(n.from, n.to))
          return
        case 'FencedCode':
          if (!diagram(state, n.node, touches, out)) fence(state, n.node, touches, out)
          return false
        case 'Table': {
          // Whole lines: the grammar's table starts after the first row's `|`.
          const from = doc.lineAt(n.from).from
          const to = doc.lineAt(n.to).to
          blocks.push({ from, to })
          if (!touches(from, to))
            out.push(
              Decoration.replace({
                widget: TableWidget.of(state, n.node, from),
                block: true,
              }).range(from, to),
            )
          else for (const l of linesOf(state, from, to)) out.push(line('cm-md-source').range(l))
          return false
        }
        default:
          return
      }
    },
  })

  lists.draw(active, out)

  // Inline maths, on the lines whose marks are hidden.
  const lastLine = doc.lineAt(within.to).number
  for (let n = doc.lineAt(within.from).number; n <= lastLine; n++) {
    if (active.has(n)) continue
    const l = doc.line(n)
    if (inBlock(l.from)) continue
    for (const m of l.text.matchAll(INLINE_MATH)) {
      const from = l.from + m.index
      if (insideCode(state, from)) continue
      out.push(
        Decoration.replace({ widget: new MathWidget(m[1]!, false) }).range(
          from,
          from + m[0].length,
        ),
      )
    }
  }
  return inOneBox(out)
}

/** Code that a tail starts in is drawn in two parts, on either side of the tail's own element. */
function inOneBox(all: Range<Decoration>[]): Range<Decoration>[] {
  const tails = all.filter((r) => r.value === TAIL)
  return all.flatMap((r) => {
    const tail = r.value === CODE && tails.find((t) => t.from > r.from && t.from < r.to)
    if (!tail) return [r]
    return [CODE_HEAD.range(r.from, tail.from), CODE_END.range(tail.from, r.to)]
  })
}

/** Every line's start from `from` to `to`, for a line decoration on each. */
function linesOf(state: EditorState, from: number, to: number): number[] {
  const starts: number[] = []
  for (let n = state.doc.lineAt(from).number; n <= state.doc.lineAt(to).number; n++)
    starts.push(state.doc.line(n).from)
  return starts
}

/** Within code, where `$` is a dollar. */
function insideCode(state: EditorState, pos: number): boolean {
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent)
    if (n.name === 'InlineCode' || n.name === 'FencedCode' || n.name === 'CodeBlock') return true
  return false
}

/**
 * `[words](address)`: a mention a chip, its words, or the words with their marks; a member their
 * name; any other link
 * underlined words, its address shown on the cursor's line, cut short; `[words][name]` with no such
 * name in the text stays as typed. False for brackets that are no link.
 */
function link(
  state: EditorState,
  node: SyntaxNode,
  active: boolean,
  touches: Touches,
  out: Range<Decoration>[],
): boolean {
  const doc = state.doc
  const parts = linkParts(node)
  if (!parts) return false
  const { open, close, url } = parts
  if (!url) {
    if (!linkOf(state, node)) return true
    if (open.to < close.from) out.push(style('cm-md-link').range(open.to, close.from))
    opener(state, node, { from: open.to, to: close.from }, active, out)
    const marks = active ? mark : hide
    out.push(marks.range(node.from, open.to), marks.range(close.from, node.to))
    return true
  }
  const address = doc.sliceString(url.from, url.to)
  const mention = mentionOf(address)
  const words = doc.sliceString(open.to, close.from)
  if (mention) {
    // The tag of a line that became a task is one on the cursor's line too: its words would say the
    // line's again.
    const { from, text } = doc.lineAt(node.to)
    const line = mention.type === 'task' ? taggedLine(text, node.to - from) : undefined
    if (!active || line !== undefined) {
      out.push(
        Decoration.replace({
          widget: new MentionWidget(mention.type, mention.id, fromLinkWords(words), line),
        }).range(node.from, node.to),
      )
      return true
    }
    // On the cursor's line the words alone: its address is nobody's to read.
    const at = words.startsWith('@') ? 1 : 0
    out.push(hide.range(node.from, open.to))
    if (at) out.push(mark.range(open.to, open.to + at))
    if (open.to + at < close.from) out.push(style('cm-md-mention').range(open.to + at, close.from))
    out.push(hide.range(close.from, node.to))
    escapes(node, out)
    return true
  }
  if (memberIn(address)) {
    out.push(hide.range(node.from, open.to), hide.range(close.from, node.to))
    if (open.to < close.from) out.push(style('cm-md-member').range(open.to, close.from))
    escapes(node, out)
    if (active) return true
    tail(state, close.from, node.to, out)
    return true
  }
  if (open.to < close.from && isFollowed(address))
    out.push(style('cm-md-link').range(open.to, close.from))
  opener(state, node, { from: open.to, to: close.from }, active, out)
  if (!active) {
    out.push(hide.range(node.from, open.to), hide.range(close.from, node.to))
    return true
  }
  out.push(mark.range(node.from, open.to), mark.range(close.from, node.to))
  // The address past its scheme is long and nobody reads it while writing: `https://…`, until the
  // cursor is in it.
  const scheme = /^[a-z]+:\/\//i.exec(address)?.[0].length ?? 0
  const cursorIn = touches(url.from, url.to)
  if (!cursorIn && address.length - scheme > 1)
    out.push(Decoration.replace({ widget: new EllipsisWidget() }).range(url.from + scheme, url.to))
  return true
}

/** The `\` before a bracket, a backtick or a `$` of a mention's name: never read, so never shown. */
function escapes(link: SyntaxNode, out: Range<Decoration>[]) {
  for (const { from } of link.getChildren('Escape')) out.push(hide.range(from, from + 1))
}

/** An address on its own, as the reader links it: its `<` and `>` marks, on the cursor's line. */
function address(state: EditorState, node: SyntaxNode, active: boolean, out: Range<Decoration>[]) {
  // One that opens nothing is text; so is where `[words][name]` is said to go, and a picture's.
  if (!linkOf(state, node) || /^(LinkReference|Image)$/.test(node.parent?.name ?? '')) return
  const url = node.getChild('URL') ?? node
  out.push(style('cm-md-link').range(url.from, url.to))
  for (const m of node.getChildren('LinkMark')) out.push((active ? mark : hide).range(m.from, m.to))
  opener(state, node, url, active, out)
}

/**
 * Marks hidden from `from` to `to` are drawn as something a row may end at: the letter before them
 * is kept on a row with the comma or full stop after them.
 */
function tail(state: EditorState, from: number, to: number, out: Range<Decoration>[]) {
  const line = state.doc.lineAt(from)
  const closes = CLOSES.exec(line.text.slice(to - line.from))?.[0]
  if (!closes) return
  const words = line.text.slice(0, from - line.from).replace(/[*_~`]+$/, '')
  if (/^\s*$/.test(words)) return
  const last = line.from + findClusterBreak(words, words.length, false)
  out.push(TAIL.range(last, to + closes.length))
}

/** The arrow after a link's words that opens it, where it opens anything. */
function opener(
  state: EditorState,
  node: SyntaxNode,
  words: { from: number; to: number },
  active: boolean,
  out: Range<Decoration>[],
) {
  const link = linkOf(state, node)
  if (!link) return
  // The last letter that shows has the arrow's room, so a row that has not enough takes both down.
  const text = state.sliceDoc(words.from, words.to)
  const end = text.replace(/[*_~`]+$/, '').length
  const widget = new OpenLinkWidget(link.address, end > 0)
  out.push(Decoration.widget({ widget, side: 1 }).range(words.to))
  if (end === 0) return
  const last = words.from + findClusterBreak(text, end, false)
  out.push(LINK_END.range(last, words.to))
  // Its own address after it is shown on the cursor's line, and wraps.
  if (active && node.to > words.to) return
  const line = state.doc.lineAt(node.to)
  const closes = CLOSES.exec(line.text.slice(node.to - line.from))?.[0]
  if (closes) out.push(TAIL.range(last, node.to + closes.length))
}

/**
 * Every `<br>` from `from`, which must start with one, to `to`: the line it breaks, or nothing at
 * a line's end, which breaks there already. Alone on its line it opens a block of HTML that runs on
 * down to the next blank one.
 */
function breaks(
  state: EditorState,
  from: number,
  to: number,
  isActive: (pos: number) => boolean,
  out: Range<Decoration>[],
) {
  const text = state.sliceDoc(from, to)
  if (text.trimStart().search(BR) !== 0) return
  for (const m of text.matchAll(BR)) {
    const at = from + m.index
    const end = at + m[0].length
    if (isActive(at)) continue
    const rest = state.sliceDoc(end, state.doc.lineAt(at).to)
    if (rest.trim() === '') {
      out.push(hide.range(at, end))
      continue
    }
    // The space after it would start the next line.
    const words = end + rest.length - rest.trimStart().length
    out.push(Decoration.replace({ widget: new BreakWidget() }).range(at, words))
  }
}

/**
 * A mermaid fence as its diagram, until entered. False for any other fence, and for one that starts
 * on a list's own line, whose mark a block in place of whole lines would hide.
 */
function diagram(
  state: EditorState,
  node: SyntaxNode,
  touches: Touches,
  out: Range<Decoration>[],
): boolean {
  const info = node.getChild('CodeInfo')
  // In any case, as the reader has it: ```Mermaid is a diagram too.
  if (!info || !/^mermaid(?!\S)/i.test(state.sliceDoc(info.from, info.to))) return false
  const { from } = state.doc.lineAt(node.from)
  const { to } = state.doc.lineAt(node.to)
  if (touches(from, to) || !/^[\s>]*$/.test(state.sliceDoc(from, node.from))) return false
  // In a quote or a list each line's words are a part of their own.
  const source = node
    .getChildren('CodeText')
    .map((part) => state.sliceDoc(part.from, part.to))
    .join('')
  if (source.trim() === '') return false
  out.push(Decoration.replace({ widget: new DiagramWidget(source), block: true }).range(from, to))
  return true
}

/** A fenced block: its code in mono; its fences a head with the language and Copy, until entered. */
function fence(state: EditorState, node: SyntaxNode, touches: Touches, out: Range<Decoration>[]) {
  const doc = state.doc
  const first = doc.lineAt(node.from)
  const last = doc.lineAt(node.to)
  const entered = touches(node.from, node.to)
  for (const l of linesOf(state, node.from, node.to)) out.push(line('cm-md-codeline').range(l))
  const edge = (which: string) => line(entered ? `${which} cm-md-entered` : which)
  out.push(edge('cm-md-codefirst').range(first.from))
  // The closing fence goes, line and all, until the block is entered; the block ends above it.
  const closed = last.number > first.number && /^\s*(```|~~~)/.test(last.text)
  const end = closed && !entered ? doc.line(last.number - 1) : last
  out.push(edge('cm-md-codelast').range(end.from))
  if (entered) return
  const info = node.getChild('CodeInfo')
  const lang = info ? doc.sliceString(info.from, info.to) : ''
  const text = node.getChild('CodeText')
  const code = text ? doc.sliceString(text.from, text.to) : ''
  out.push(
    Decoration.replace({ widget: new CodeHeadWidget(lang, code) }).range(first.from, first.to),
  )
  if (closed) out.push(Decoration.replace({ block: true }).range(last.from, last.to))
}

/**
 * What is drawn. `read` is the whole of it with no cursor in it, kept while the text stands: as the
 * cursor moves, only the blocks it is in are drawn anew, over it.
 */
type Drawn = { all: DecorationSet; outer: DecorationSet; atomic: DecorationSet }
type Preview = Drawn & { read: Drawn }

const SETS: Record<keyof Drawn, (r: Range<Decoration>) => boolean> = {
  all: (r) => !isOuter(r),
  // Round the boxes in it, one that is all of it too: marks as long as each other nest either way.
  outer: (r) => isOuter(r),
  // Only what is drawn in place of text is one thing to the cursor: styled words stay words. A
  // block (a table, a formula, a fence's end) is not: the arrows go into it, and it shows its
  // source.
  atomic: (r) => r.value.point && r.from < r.to && !r.value.spec.block,
}
const sets = (of: (name: keyof Drawn) => DecorationSet): Drawn => ({
  all: of('all'),
  outer: of('outer'),
  atomic: of('atomic'),
})

function preview(state: EditorState, was?: Preview): Preview {
  let read = was?.read
  if (!read) {
    const ranges = previewDecorations(state, { from: 0, to: state.doc.length }, false)
    read = sets((name) => RangeSet.of(ranges.filter(SETS[name]), true))
  }
  let drawn = read
  for (const span of writtenIn(state)) {
    const ranges = previewDecorations(state, span)
    drawn = sets((name) =>
      drawn[name].update({
        filterFrom: span.from,
        filterTo: span.to,
        filter: (from, to) => to < span.from || from > span.to,
        add: ranges.filter(SETS[name]),
        sort: true,
      }),
    )
  }
  return { ...drawn, read }
}

/** The stretches the selection is in while writing: whole lines, and all of each block on them. */
function writtenIn(state: EditorState): Span[] {
  if (!isWriting(state)) return []
  const spans: Span[] = []
  for (const r of state.selection.ranges) {
    const last = spans.at(-1)
    let from = drawnFrom(state, r.from)
    let { to } = state.doc.lineAt(r.to)
    if (last && to <= last.to) continue
    for (let grown = true; grown;) {
      const was = to - from
      syntaxTree(state).iterate({
        from,
        to,
        enter: (n) => {
          if (n.type.isTop) return
          from = Math.min(from, state.doc.lineAt(n.from).from)
          to = Math.max(to, state.doc.lineAt(n.to).to)
          return false
        },
      })
      grown = to - from > was
    }
    if (last && from <= last.to) last.to = Math.max(last.to, to)
    else spans.push({ from, to })
  }
  return spans
}

/** The cursor onto the next line up or down when that line is inside a block drawn whole. */
function intoBlock(view: EditorView, field: StateField<Preview>, step: 1 | -1): boolean {
  const { state } = view
  const sel = state.selection.main
  if (!sel.empty) return false
  const line = state.doc.lineAt(sel.head)
  const n = line.number + step
  if (n < 1 || n > state.doc.lines) return false
  const next = state.doc.line(n)
  let block: { from: number; to: number } | null = null
  // In the source there is nothing drawn to step into.
  const drawn = state.field(field, false)
  if (!drawn) return false
  drawn.all.between(next.from, next.to, (from, to, d) => {
    if (d.spec.block && from <= next.from && to >= next.to) block = { from, to }
  })
  if (!block) return false
  const { from, to } = block as { from: number; to: number }
  view.dispatch({
    selection: { anchor: step === 1 ? from : state.doc.lineAt(to).from },
    scrollIntoView: true,
  })
  return true
}

const isOuter = (r: Range<Decoration>) =>
  r.value === TAIL || (r.value.spec as { class?: string }).class === LEAD

/** The preview's decorations, redrawn when the text, the cursor or the parse moves on. */
export const livePreview = StateField.define<Preview>({
  create: (state) => preview(state),
  update(value, tr) {
    if (tr.docChanged || syntaxTree(tr.state) !== syntaxTree(tr.startState))
      return preview(tr.state)
    if (tr.selection || tr.effects.some((e) => e.is(focusMoved))) return preview(tr.state, value)
    return value
  },
  provide: (field) => [
    writing,
    // The content's own focus and blur, as they happen: CodeMirror's notice of a focus change
    // compares after a pause, and misses a blur and refocus inside it (the outline's jump).
    EditorView.domEventHandlers({
      focus: (_, view) => view.dispatch({ effects: focusMoved.of(true) }),
      blur: (_, view) => view.dispatch({ effects: focusMoved.of(false) }),
    }),
    EditorView.domEventHandlers({
      compositionstart: (_, view) => void (view.dom.dataset.composing = ''),
      compositionend: (_, view) => void delete view.dom.dataset.composing,
    }),
    EditorView.decorations.from(field, (p) => p.all),
    EditorView.outerDecorations.from(field, (p) => p.outer),
    // A chip or a box is one thing to the cursor: it steps over it and deletes it whole.
    EditorView.atomicRanges.of((view) => view.state.field(field).atomic),
    wholeMention((state) => state.field(field, false)?.atomic ?? null),
    // Up and down step over a drawn block, as CodeMirror moves by what is on screen: into it
    // instead, which shows its source.
    Prec.high(
      keymap.of([
        { key: 'ArrowDown', run: (view) => intoBlock(view, field, 1) },
        { key: 'ArrowUp', run: (view) => intoBlock(view, field, -1) },
      ]),
    ),
  ],
})

/** Up (-1) or down (1) a line into a block drawn whole, as the arrows do: for Vim's k and j. */
export const stepIntoBlock = (view: EditorView, step: 1 | -1) => intoBlock(view, livePreview, step)
