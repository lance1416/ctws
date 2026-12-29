import { syntaxTree } from '@codemirror/language'
import type { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import type { SyntaxNode } from '@lezer/common'
import { isMac } from '../keyboard/keys'
import { isLetter, leads, webAddress } from '../notes/webAddress'

/** A link in the text: from its first mark to its last, and the address it opens. */
export type TextLink = { from: number; to: number; address: string }

/** An address as Markdown writes it inside a link: its `<…>`, escapes and `&amp;` taken off. */
const written = (address: string) =>
  address
    .replace(/^<(.*)>$/, '$1')
    .replace(/\\([!-/:-@[-`{-~])/g, '$1')
    .replace(/&amp;/g, '&')

/** An address on its own, with the scheme it goes without: `www.…`, `mira@…`. */
const complete = (address: string) =>
  /^www\./i.test(address)
    ? `http://${address}`
    : /^[^\s:/]+@/.test(address)
      ? `mailto:${address}`
      : address

/** What `[words](address)` is made of: its two brackets, and where its own address is. */
type LinkParts = { open: SyntaxNode; close: SyntaxNode; url: SyntaxNode | null }

/**
 * A `Link` node's parts, or null for brackets that say no address: `[words]`. The words may hold
 * an address too, and it is only words: the link's own is after the `]`. `url` is null where the
 * address is missing, or given elsewhere as in `[words][name]`.
 */
export function linkParts(node: SyntaxNode): LinkParts | null {
  if (node.name !== 'Link') return null
  const [open, close, round] = node.getChildren('LinkMark')
  if (!open || !close || !(round || node.getChild('LinkLabel'))) return null
  return { open, close, url: node.getChildren('URL').find((u) => u.from >= close.to) ?? null }
}

/** Whether the read view follows a link's address, given as it is written: any other is text. */
export const isFollowed = (address: string) => leads(written(address))

/**
 * The link a node of the text is, if it opens anything: `[words](address)`, `<address>`, or an
 * address on its own. A mention is not one: it opens nothing outside the app.
 */
export function linkOf(state: EditorState, node: SyntaxNode): TextLink | null {
  const url =
    node.name === 'URL'
      ? node
      : node.name === 'Autolink'
        ? node.getChild('URL')
        : linkParts(node)?.url
  if (!url) return null
  const text = state.sliceDoc(url.from, url.to)
  const address = webAddress(node.name === 'Link' ? written(text) : complete(text))
  return address ? { from: node.from, to: node.to, address } : null
}

const CODE = new Set(['InlineCode', 'FencedCode', 'CodeBlock'])

/** Whether the character at `pos` is in code. */
export function inCode(state: EditorState, pos: number): boolean {
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent)
    if (CODE.has(n.name)) return true
  return false
}

/** The link the character at `pos` is in; none in code, where an address is only text. */
export function linkAt(state: EditorState, pos: number): TextLink | null {
  let found: TextLink | null = null
  for (let n: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1); n; n = n.parent) {
    if (CODE.has(n.name)) return null
    // A link's own address is the answer for all of it, refused or not; never one in its words.
    if (linkParts(n)) return linkOf(state, n)
    found = linkOf(state, n) ?? found
  }
  return found
}

/** As a link of the read view opens it: a page in a new tab, which knows nothing of this one. */
function openAddress(address: string): void {
  const a = document.createElement('a')
  a.href = address
  if (!isLetter(address)) a.target = '_blank'
  a.rel = 'noopener noreferrer'
  a.click()
}

/** Opens the link the cursor is on, for vim's `gx`. */
export function openLinkAtCursor(view: EditorView): void {
  const link = linkAt(view.state, view.state.selection.main.head)
  if (link) openAddress(link.address)
}

/** The link under the pointer: under one of its characters, not in the space beside it. */
function linkUnder(view: EditorView, e: MouseEvent): TextLink | null {
  const near = view.posAtCoords({ x: e.clientX, y: e.clientY })
  if (near === null) return null
  for (const pos of [near, near - 1]) {
    const box = pos < 0 ? null : view.coordsForChar(pos)
    const inside =
      box &&
      e.clientX >= box.left &&
      e.clientX <= box.right &&
      e.clientY >= box.top &&
      e.clientY <= box.bottom
    if (inside) return linkAt(view.state, pos)
  }
  return null
}

/** Whether a press is one that opens a link, rather than putting the cursor in it. */
const opens = (e: MouseEvent) =>
  e.button === 0 && (isMac ? e.metaKey : e.ctrlKey) && !e.altKey && !e.shiftKey

/** What the button went down on, if on a link and to open it. */
let pressed: { address: string; x: number; y: number } | null = null

/** How far the pointer may slip in a click; further is a drag. */
const SLIP = 4

/**
 * The button goes down, on the link of this address or on none. That settles what the click may
 * open: the press may show the line's source, and move an address under the pointer. Says whether
 * the press is the link's.
 */
export function pressLink(e: MouseEvent, address: string | undefined): boolean {
  pressed = address !== undefined && opens(e) ? { address, x: e.clientX, y: e.clientY } : null
  return pressed !== null
}

/** The click that ends it: opens the link pressed, unless the pointer was moved. */
export function releaseLink(e: MouseEvent): boolean {
  const link = pressed
  pressed = null
  if (!link) return false
  if (opens(e) && Math.hypot(e.clientX - link.x, e.clientY - link.y) <= SLIP)
    openAddress(link.address)
  return true
}

/**
 * Ctrl click, ⌘ on a Mac, on a link opens it. The press is the link's alone, so the cursor stays; a
 * plain one is the cursor's.
 */
export const followLinks = EditorView.domEventHandlers({
  mousedown: (e, view) => pressLink(e, opens(e) ? linkUnder(view, e)?.address : undefined),
  click: releaseLink,
})
