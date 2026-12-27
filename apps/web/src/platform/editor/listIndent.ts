import { countColumn, type EditorState, type Range } from '@codemirror/state'
import { Decoration } from '@codemirror/view'
import type { SyntaxNodeRef } from '@lezer/common'

/**
 * Where a list's words start. Every row of an item starts there, its first after its mark and the
 * rest under it, so the line is set in that far, and what is before the words is put in boxes of a
 * fixed width that fill the room: the same whether they hold the mark as typed or what is drawn for
 * it, so nothing moves as the cursor comes and goes. All from the text: nothing on the page is
 * measured. In rem.
 *
 * Only a line that is typed in: one at the edge, which Markdown joins to the item over it all the
 * same, stays at the edge, as it is where a list is left.
 */

/** A letter of the marks' mono, at its size and at the smaller one of a task's (editor.css). */
const CELL = 0.4875
const TASK_CELL = 0.39375
/** How far in a level goes, as the reader's lists do; deep ones less, to leave their words room. */
const STEP = 1.5
const DEEP_STEP = 0.75
const DEEP = 6
/** A task's box, and the room to its words. */
const TASK = 1.625
const TASK_MARK = 1.4375
/** The least room between a mark and the words. */
const GAP = 0.25
/** What a quote's marks may take of the room at its edge, and spaces of the room at the text's. */
const QUOTE = 1.25
const EDGE = 0.5

type Span = { from: number; to: number }
type List = { depth: number; parent: Item | null; letters: number }
type Item = { list: List; mark: Span | null; box: Span | null }
/** What is before a line's words, in the order it is written. */
type Lead = Span & { item: Item | null; quote: boolean }

/** Round what is drawn in place of all of its text too, which is otherwise left beside it. */
const ROUND = { inclusiveStart: true, inclusiveEnd: true }

const rem = (n: number) => `${Number(n.toFixed(4))}rem`

/** The few there are of each, kept: a long list is laid out again at every move of the cursor. */
const boxes = new Map<string, Decoration>()
const places = new Map<string, Decoration>()
const kept = (all: Map<string, Decoration>, key: string, make: () => Decoration) => {
  let one = all.get(key)
  if (!one) all.set(key, (one = make()))
  return one
}

const MARK = Decoration.mark({ class: 'cm-md-mark' })
const SPACES = 'cm-md-box-spaces'
/** Round all that is before a line's words: no break in it, or after it. */
export const LEAD = Decoration.mark({ ...ROUND, class: 'cm-md-lead' })

/** `from` to `to` in a box `width` wide: closed up where it would not fit, spaces spread over it. */
function box({ from, to }: Span, width: number, cls = '', cell = CELL): Range<Decoration> {
  const letters = to - from
  return kept(boxes, `${letters} ${width} ${cls}`, () => {
    const spread = letters * cell > width || cls === SPACES
    const spacing = spread ? `;letter-spacing:${rem(width / letters - cell)}` : ''
    return Decoration.mark({
      ...ROUND,
      class: `cm-md-mark cm-md-box${cls && ` ${cls}`}`,
      attributes: { style: `--md-box:${rem(width)}${spacing}` },
    })
  }).range(from, to)
}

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
        this.lists.push({ depth: this.lists.length + 1, parent: item, letters: 0 })
        return
      case 'ListItem':
        this.items.push({ list: this.lists.at(-1)!, mark: null, box: null })
        return
      case 'ListMark': {
        if (!item) return
        item.mark = { from: n.from, to: n.to }
        item.list.letters = Math.max(item.list.letters, n.to - n.from)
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
      if (end === undefined) ends.set(item, (end = endOf(item.list.parent) + widthOf(item)))
      return end
    }
    for (const l of active) this.begun(l)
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
    if (this.words.has(number) || !/^[ \t>]*[ \t]$/.test(text)) return
    let above = number - 1
    while (above > 0 && /^[ \t>]*$/.test(doc.line(above).text)) above--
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
    const drawn: Range<Decoration>[] = []
    /** The next character not in a box, and how far in the boxes have come. */
    let at = line.from
    let x = 0
    const skip = (from: number) => {
      while (from < line.to && /[ \t]/.test(line.text[from - line.from]!)) from++
      return from
    }
    /** From `at` to `to` over the edge, taking no room. */
    const hang = (to: number, most: number) => {
      drawn.push(box({ from: at, to }, Math.min((to - at) * CELL, most), 'cm-md-box-out'))
      at = to
    }
    /** The spaces up to `to` take the room up to `end`; where there is none, they hang out. */
    const fill = (to: number, end: number, cls = SPACES) => {
      if (at < to && end > x) {
        drawn.push(box({ from: at, to }, end - x, cls))
        x = end
      } else if (at < to && item) hang(to, EDGE)
      at = to
    }
    for (let i = 0; i < leads.length; i++) {
      const lead = leads[i]!
      if (lead.quote) {
        // The quote's own spaces before its mark, where it is in an item.
        fill(lead.from, endOf(lead.item))
        // `> > `, one after the other, are one: over the edge of the quote, taking no room.
        let to = pastSpace(this.state, lead.to)
        while (leads[i + 1]?.quote && leads[i + 1]!.from === to)
          to = pastSpace(this.state, leads[++i]!.to)
        if (active) {
          // Spaces after them with no room of their own go with them, to be in order.
          const next = leads[i + 1]
          const room = next ? endOf(next.quote ? next.item : next.item!.list.parent) : endOf(item)
          if (item && room <= x) to = next ? next.from : skip(to)
          hang(to, QUOTE)
        }
        at = to
        continue
      }
      const own = lead.item!
      fill(lead.from, endOf(own.list.parent))
      const mark = own.box ?? lead
      const width = own.box ? TASK_MARK : (mark.to - mark.from) * CELL
      drawn.push(box(mark, width, own.box ? 'cm-md-box-task' : '', own.box ? TASK_CELL : CELL))
      x += width
      at = mark.to
      fill(skip(at), endOf(own), 'cm-md-box-gap')
    }
    const last = leads.at(-1)
    if (item && (last?.quote || item !== last?.item)) fill(skip(at), endOf(item))
    // A mark alone stands where it will with words after it.
    if (item && at === line.to) x = endOf(item)
    if (item) out.push(place(endOf(item), x).range(line.from))
    if (drawn.length > 0) out.push(LEAD.range(drawn[0]!.from, drawn.at(-1)!.to), ...drawn)
  }
}

/** From an item's edge to its words: a list's numbers all as wide as its widest. */
function widthOf({ list, box }: Item): number {
  if (box) return TASK
  return Math.max(list.depth > DEEP ? DEEP_STEP : STEP, list.letters * CELL + GAP)
}
