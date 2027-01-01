import { linkLabel } from '../ui/url'
import { webAddress } from './webAddress'

/** The parts of a drawn note's tree this reads. */
export type Node = {
  type: string
  tagName?: string
  properties?: Record<string, unknown>
  children?: Node[]
  value?: string
}

/**
 * A picture from outside as a link to it: fetching it would tell its server who reads the note, and
 * when. One whose address would not open is text: its words, or else that address. Inside a link it
 * is its words, which that link opens. A picture of CTWS itself stays one. Runs on the
 * sanitised tree, which has no button and no `data-picture` of its own: what this adds is known by them.
 */
export const rehypeOutsidePictures = () => (tree: Node) => {
  const links: Node[] = []
  replaceIn(tree, false, links)
  const shown = links.slice(0, MOST_SHOWN)
  for (const link of shown) link.properties!.dataPicture = 'shown'
  if (shown.length > 0)
    tree.children!.unshift({
      type: 'element',
      tagName: 'button',
      properties: { dataPictures: shown.length },
      children: [],
    })
}

/** Of one text, for one press: each is fetched by the server. The rest stay links. */
const MOST_SHOWN = 30

/** `links` takes each picture made a link, in the order they are read. */
function replaceIn(parent: Node, isLinked: boolean, links: Node[]) {
  if (!parent.children) return
  parent.children = parent.children.map((node) => {
    if (node.tagName !== 'img') {
      replaceIn(node, isLinked || node.tagName === 'a', links)
      return node
    }
    const src = String(node.properties?.src ?? '')
    if (isOwn(src)) return node
    const alt = String(node.properties?.alt ?? '')
    if (isLinked) return { type: 'text', value: alt }
    if (!webAddress(src)) return { type: 'text', value: alt.trim() || src }
    const link = {
      ...node,
      tagName: 'a',
      properties: { href: src, dataPicture: 'link' },
      children: [{ type: 'text', value: alt.trim() || linkLabel(src) }],
    }
    links.push(link)
    return link
  })
}

/** Whether the browser would ask this server for it. An address from the page it is on is no one's. */
function isOwn(src: string): boolean {
  if (!/^(\/|https?:)/i.test(src)) return false
  const here = globalThis.location?.origin ?? 'http://localhost'
  try {
    return new URL(src, here).origin === here
  } catch {
    return false
  }
}
