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
 * is its words, which that link opens. A picture of CTWS itself stays one. Runs on the sanitised tree.
 */
export const rehypeOutsidePictures = () => (tree: Node) => replaceIn(tree, false)

function replaceIn(parent: Node, isLinked: boolean) {
  if (!parent.children) return
  parent.children = parent.children.map((node) => {
    if (node.tagName !== 'img') {
      replaceIn(node, isLinked || node.tagName === 'a')
      return node
    }
    const src = String(node.properties?.src ?? '')
    if (isOwn(src)) return node
    const alt = String(node.properties?.alt ?? '')
    if (isLinked) return { type: 'text', value: alt }
    const words = alt.trim() || src
    if (!webAddress(src)) return { type: 'text', value: words }
    return {
      ...node,
      tagName: 'a',
      properties: { href: src },
      children: [{ type: 'text', value: words }],
    }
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
