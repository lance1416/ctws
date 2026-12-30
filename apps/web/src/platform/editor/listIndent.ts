import { countColumn, type EditorState, type Range } from '@codemirror/state'
import { Decoration } from '@codemirror/view'
import type { SyntaxNodeRef } from '@lezer/common'

/**
 * Where a list's words start. Every row of an item starts there, its first after its mark and the
 * rest under it: the line is set in that far, and what is before the words fills the room in boxes
 * that are at least so wide, whether they hold the mark as typed or what is drawn for it. All from
 * the text: nothing on the page is measured. In rem.
 *
 * The last space before the words is in no box: it is the text's own, and what is typed after it,
 * an input method's letters too, is written into it and is to look as the words do. A space is not
 * as wide in every type or on every machine, so the words are as far off their place as that one
 * is off `SPACE`: half a pixel.
 *
 * Only a line that is typed in: one at the edge, which Markdown joins to the item over it all the
 * same, stays at the edge, as it is where a list is left.
 */

/** A space of the text, about. */
const SPACE = 0.28
/** Room enough for a letter of the marks' mono, and for a space, where each is set in whole pixels. */
const CELL = 0.5
const GAP = 0.32
/** How far in a level goes, as the reader's lists do; deeper ones only as far as their marks need. */
const STEP = 1.5
const DEEP = 6
/** A task's box and the room to its words. */
const TASK = 1.625
/** What a quote's marks may take of the room at its edge. */
const QUOTE = 1.25

type Span = { from: number; to: number }
/** The most letters its marks have, and the most spaces before them. */
type List = { depth: number; parent: Item | null; letters: number; spaces: number }
type Item = { list: List; mark: Span | null; box: Span | null }
/** What is before a line's words, in the order it is written. */
type Lead = Span & { item: Item | null; quote: boolean }

/** Round what is drawn in place of all of its text too, which is otherwise left beside it. */
const ROUND = { inclusiveStart: true, inclusiveEnd: true }

const rem = (n: number) => `${Number(n.toFixed(4))}rem`

/** The few there are of each, kept: a long list is laid out again at every move of the cursor. */
const boxes = new Map<string, Decoration>()
const places = new Map<string, Decoration>()
const leadings = new Map<string, Decoration>()
const kept = (all: Map<string, Decoration>, key: string, make: () => Decoration) => {
  let one = all.get(key)
  if (!one) all.set(key, (one = make()))
  return one
}

const MARK = Decoration.mark({ class: 'cm-md-mark' })
const TASK_MARK = Decoration.mark({ class: 'cm-md-mark cm-md-mark-task' })
/** Round all that is before a line's words: no break in it, or after it. `over` the edge by so much. */
const lead = (over: number) =>
  kept(leadings, `${over}`, () =>
    Decoration.mark({
      ...ROUND,
      class: LEAD,
      ...(over ? { attributes: { style: `margin-inline-start:${rem(-over)}` } } : {}),
    }),
  )
export const LEAD = 'cm-md-lead'
/** The space the words follow. */
const LAST = Decoration.mark({ ...ROUND, class: 'cm-md-space' })

/** `from` to `to` in a box at least `width` wide. */
const box = ({ from, to }: Span, width: number, tabs: number) =>
  kept(boxes, `${width} ${tabs}`, () =>
    Decoration.mark({
      ...ROUND,
      class: 'cm-md-box',
      attributes: {
        style: `--md-box:${rem(width)}` + (tabs ? `;tab-size:${rem(width / tabs)}` : ''),
      },
    }),
  ).range(from, to)

/** A line whose words start `words` in, drawn back by the `lead` before them. */
const place = (words: number, lead: number) =>
  kept(places, `${words} ${lead}`, () =>
    Decoration.line({
      class: 'cm-md-item',
      attributes: { style: `--md-words:${rem(words)};--md-lead:${rem(lead)}` },
    }),
  )

/** A quote's mark and the space after it, where there is one: it may be typed without. */
export const pastSpace = ({ doc }: EditorState, to: number) =>
  /[ \t]/.test(doc.sliceString(to, to + 1)) ? to + 1 : to

/**
 * A line with only spaces in it, a quote’s marks before them or not: what is typed there may go on
 * with the item over it.
 */
const isBegun = (text: string) => /^[ \t>]*[ \t]$/.test(text)

/** The last line over this one with words on it, by number; 0 for none. */
function wordsAbove({ doc }: EditorState, number: number): number {
  let above = number - 1
  while (above > 0 && /^[ \t>]*$/.test(doc.line(above).text)) above--
  return above
}

/** Where what decides how the cursor's line is drawn starts: over it, where it is only spaces. */
export function drawnFrom(state: EditorState, pos: number): number {
  const line = state.doc.lineAt(pos)
  if (!isBegun(line.text)) return line.from
  return state.doc.line(Math.max(1, wordsAbove(state, line.number))).from
}

/** Follows a walk of the syntax tree, then gives the lines of its lists their places. */
export class ListIndent {
  private readonly items: Item[] = []
  private readonly lists: List[] = []
  /** The item each quote is in, outermost first. */
  private readonly quotes: (Item | null)[] = []
  /** By line number: what is before the words, and the item the words are of. */
  private readonly leads = new Map<number, Lead[]>()
  private readonly words = new Map<number, Item>()
  /** Marks on a block's own lines: only grey, where the block shows them. */
  private readonly bare: Lead[] = []

  constructor(private readonly state: EditorState) {}

  enter(n: SyntaxNodeRef) {
    const { doc } = this.state
    const item = this.items.at(-1) ?? null
    switch (n.name) {
      case 'BulletList':
      case 'OrderedList':
        this.lists.push({ depth: this.lists.length + 1, parent: item, letters: 0, spaces: 0 })
        return
      case 'ListItem':
        this.items.push({ list: this.lists.at(-1)!, mark: null, box: null })
        return
      case 'ListMark': {
        if (!item) return
        item.mark = { from: n.from, to: n.to }
        const { list } = item
        list.letters = Math.max(list.letters, n.to - n.from)
        list.spaces = Math.max(list.spaces, this.spacesBefore(n.from))
        this.lead(n.from, { from: n.from, to: n.to, item, quote: false })
        this.words.set(doc.lineAt(n.from).number, item)
        return
      }
      case 'TaskMarker':
        if (item?.mark) item.box = { from: item.mark.from, to: n.to }
        return
      case 'Blockquote':
        this.quotes.push(item)
        return
      case 'QuoteMark': {
        // A line's marks are its quotes', in their order.
        const before = this.leads.get(doc.lineAt(n.from).number)?.filter((l) => l.quote).length ?? 0
        const of = this.quotes[before] ?? null
        this.lead(n.from, { from: n.from, to: n.to, item: of, quote: true })
        return
      }
      case 'Paragraph':
      case 'Task':
      case 'HTMLBlock':
        if (item) this.own(item, n)
        return
      case 'FencedCode':
      case 'Table':
        // Set as blocks, from the edge.
        if (item)
          for (let l = doc.lineAt(n.from).number; l <= doc.lineAt(n.to).number; l++) {
            this.words.delete(l)
            this.bare.push(...(this.leads.get(l) ?? []))
            this.leads.delete(l)
          }
        return
      default:
        if (item && /^(?:ATX|Setext)Heading/.test(n.name)) this.own(item, n)
    }
  }

  leave(n: SyntaxNodeRef) {
    if (n.name === 'ListItem') this.items.pop()
    else if (n.name === 'Blockquote') this.quotes.pop()
    else if (n.name === 'BulletList' || n.name === 'OrderedList') this.lists.pop()
  }

  /** From the edge, or the quote's; a tab is as wide as its room. */
  private spacesBefore(pos: number): number {
    const line = this.state.doc.lineAt(pos)
    const quote = this.leads.get(line.number)?.at(-1)
    const from = quote ? pastSpace(this.state, quote.to) : line.from
    return line.text.slice(from - line.from, pos - line.from).replaceAll('\t', '').length
  }

  private own(item: Item, { from, to }: Span) {
    const { doc } = this.state
    for (let l = doc.lineAt(from).number; l <= doc.lineAt(to).number; l++) this.words.set(l, item)
  }

  /** The item whose words a line starts with; the quote's, where it is at the quote's edge. */
  private itemOf(number: number, leads: Lead[]): Item | null {
    const item = this.words.get(number) ?? null
    if (!item || leads.some((l) => !l.quote)) return item
    const line = this.state.doc.line(number)
    const quote = leads.at(-1)
    const from = quote ? pastSpace(this.state, quote.to) : line.from
    return /^[ \t]/.test(line.text.slice(from - line.from)) ? item : (quote?.item ?? null)
  }

  private lead(pos: number, lead: Lead) {
    const l = this.state.doc.lineAt(pos).number
    const all = this.leads.get(l)
    if (all) all.push(lead)
    else this.leads.set(l, [lead])
  }

  /** Adds the boxes and the lines set in, a quote's marks among them on the cursor's lines. */
  draw(active: ReadonlySet<number>, out: Range<Decoration>[]) {
    for (const { from, to } of this.bare) out.push(MARK.range(from, to))
    // Asked for in the order of the text, so a list's parent is always worked out before it.
    const ends = new Map<Item, number>()
    const endOf = (item: Item | null): number => {
      if (!item) return 0
      let end = ends.get(item)
      if (end === undefined) {
        const edge = endOf(item.list.parent)
        ends.set(item, (end = edge + widthOf(item, edge)))
      }
      return end
    }
    // Where something can be typed: not on each line of a selection.
    for (const { empty, head } of this.state.selection.ranges) {
      const l = this.state.doc.lineAt(head).number
      if (empty && active.has(l)) this.begun(l)
    }
    for (const l of new Set([...this.leads.keys(), ...this.words.keys()]))
      this.line(l, active.has(l), endOf, out)
  }

  /**
   * The cursor's line with only spaces in it, no part of the tree yet: of the item it will be of
   * with a letter after them, so that it does not move as one is typed.
   */
  private begun(number: number) {
    const { doc } = this.state
    const { text } = doc.line(number)
    if (this.words.has(number) || !isBegun(text)) return
    const above = wordsAbove(this.state, number)
    let item = this.words.get(above) ?? null
    // Next to its words it goes on with them; after a blank line it must be in as far as they are.
    if (above < number - 1)
      while (item?.mark) {
        const at = doc.lineAt(item.mark.from)
        const words = item.mark.to + 1 - at.from
        if (countColumn(text, 4) >= countColumn(at.text, 4, words)) break
        item = item.list.parent
      }
    if (item) this.words.set(number, item)
  }

  private line(
    number: number,
    active: boolean,
    endOf: (item: Item | null) => number,
    out: Range<Decoration>[],
  ) {
    const line = this.state.doc.line(number)
    const leads = this.leads.get(number) ?? []
    const item = this.itemOf(number, leads)
    const boxed: Range<Decoration>[] = []
    /** The next character not in a box, and how far in the boxes have come. */
    let at = line.from
    let x = 0
    let over = 0
    const fill = (to: number, width: number) => {
      const tabs = line.text.slice(at - line.from, to - line.from).split('\t').length - 1
      if (at < to) boxed.push(box({ from: at, to }, width, tabs))
      at = to
    }
    /** Up to `to`, the last space on its own, and how wide it all is: a space alone is one. */
    const lastly = (to: number, width: number) => {
      if (line.text[to - 1 - line.from] !== ' ') {
        fill(to, width)
        return width
      }
      const alone = at === to - 1
      fill(to - 1, width - SPACE)
      boxed.push(LAST.range(at, to))
      at = to
      return alone ? SPACE : width
    }
    for (let i = 0; i < leads.length; i++) {
      const mark = leads[i]!
      if (mark.quote) {
        if (active) out.push(MARK.range(mark.from, mark.to))
        // In an item it has the room to the item's words; at their edge none, and is over it.
        if (x < endOf(mark.item)) continue
        let to = pastSpace(this.state, mark.to)
        while (leads[i + 1]?.quote && leads[i + 1]!.from === to) {
          const next = leads[++i]!
          if (active) out.push(MARK.range(next.from, next.to))
          to = pastSpace(this.state, next.to)
        }
        if (active) over = lastly(to, Math.min((to - at) * CELL, QUOTE))
        at = to
        continue
      }
      const { list, box } = mark.item!
      const edge = endOf(list.parent)
      if (at < mark.from && x < edge) {
        const to = edge + spacesOver(list, edge)
        fill(mark.from, to - x)
        x = to
      }
      out.push(box ? TASK_MARK.range(box.from, box.to) : MARK.range(mark.from, mark.to))
    }
    if (item) {
      let to = at
      const last = leads.at(-1)
      if (last) to = Math.max(at, last.quote ? pastSpace(this.state, last.to) : last.to)
      if (last && !last.quote && item.box) to = Math.max(to, item.box.to)
      while (to < line.to && /[ \t]/.test(line.text[to - line.from]!)) to++
      // A quote's marks that are hidden are no last space.
      if (!active)
        for (let i = leads.length - 1; leads[i]?.quote && at < leads[i]!.from; i--)
          if (to === pastSpace(this.state, leads[i]!.to)) to = leads[i]!.from
      const words = endOf(item)
      if (at < to) x += lastly(to, words - x)
      out.push(place(words, x).range(line.from))
    }
    if (boxed.length > 0) out.push(lead(over).range(boxed[0]!.from, at), ...boxed)
  }
}

/** The room for spaces before a list's marks that there is not before its edge. */
const spacesOver = (list: List, edge: number) => Math.max(0, list.spaces * GAP - edge)

/** From an item's edge to its words: a list's marks all as wide as its widest. */
function widthOf({ list, box }: Item, edge: number): number {
  const spaces = spacesOver(list, edge)
  if (box) return spaces + TASK
  return Math.max(list.depth > DEEP ? 0 : STEP, spaces + list.letters * CELL + SPACE)
}
