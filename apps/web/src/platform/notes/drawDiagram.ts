import { shownScheme } from '../ui/theme'
import { purifyDiagram, scopeDiagramStyles, sizeDiagram } from './mermaidSvg'

/** A counter: mermaid builds CSS selectors from the id. */
let seq = 0

/** The app's theme, read off its custom properties; only mermaid's `base` theme takes these. */
function themeVariables(): Record<string, string> {
  const css = getComputedStyle(document.documentElement)
  const token = (name: string) => css.getPropertyValue(name).trim()
  return {
    background: token('--color-ground'),
    primaryColor: token('--color-panel'),
    primaryTextColor: token('--color-ink'),
    primaryBorderColor: token('--color-line-strong'),
    secondaryColor: token('--color-hover'),
    tertiaryColor: token('--color-chrome'),
    lineColor: token('--color-line-strong'),
    textColor: token('--color-ink'),
    mainBkg: token('--color-panel'),
    nodeBorder: token('--color-line-strong'),
    clusterBkg: token('--color-chrome'),
    clusterBorder: token('--color-line'),
    edgeLabelBackground: token('--color-ground'),
    fontFamily: token('--font-sans'),
    fontSize: '14px',
  }
}

/** A diagram as mermaid wrote it: untrusted, until `placeDiagram` puts it on the page. */
export type Drawing = {
  readonly id: string
  readonly svg: string
  /** How high it was when it was last on the page. */
  height?: number
}

/** The last ones drawn: a diagram shown again, or in the editor after it was read, is there at once. */
const KEPT = 40
const drawings = new Map<string, Drawing>()
/** Its colours are part of a drawing. */
const keyOf = (source: string) => `${shownScheme()}\n${source}`

export const drawnBefore = (source: string): Drawing | undefined => drawings.get(keyOf(source))

/** `source` drawn by mermaid in the scheme shown. For a fault in it, throws mermaid's words. */
export async function drawDiagram(source: string): Promise<Drawing> {
  const key = keyOf(source)
  const before = drawings.get(key)
  if (before) return before
  const { default: mermaid } = await import('mermaid')
  mermaid.initialize({
    // Mermaid's default, written out so it cannot drift.
    securityLevel: 'strict',
    startOnLoad: false,
    // Else its own drawing of a fault stays at the end of the page.
    suppressErrorRendering: true,
    // An HTML label is a `<foreignObject>`, which the sanitiser drops; SVG `<text>` survives.
    htmlLabels: false,
    flowchart: { htmlLabels: false },
    class: { htmlLabels: false },
    // Bounds on one note's work. Both keys are in mermaid's `secure` list, so a diagram
    // cannot raise them.
    maxTextSize: 20000,
    maxEdges: 200,
    // Mermaid's own list, and the CSS a diagram could bring in an init directive or its front
    // matter: mermaid applies it in the page as it draws, before the svg is sanitised, so
    // a `url(` in it would be fetched.
    secure: [
      'secure',
      'securityLevel',
      'startOnLoad',
      'maxTextSize',
      'suppressErrorRendering',
      'maxEdges',
      'themeCSS',
      'fontFamily',
      'altFontFamily',
    ],
    theme: 'base',
    themeVariables: themeVariables(),
  })
  const id = `ctws-diagram-${++seq}`
  // `bindFunctions` is never called: it turns a diagram's `click` directives into listeners.
  const { svg } = await mermaid.render(id, source)
  const drawing: Drawing = { id, svg }
  drawings.set(key, drawing)
  const oldest = drawings.keys().next().value
  if (drawings.size > KEPT && oldest !== undefined) drawings.delete(oldest)
  return drawing
}

/**
 * Puts a drawing in `host`, which must be in the document. Adopted as nodes, never re-parsed from a
 * string; its styles are scoped before anything is laid out.
 */
export function placeDiagram(host: Element, { id, svg }: Drawing): void {
  host.replaceChildren(purifyDiagram(svg))
  scopeDiagramStyles(host, id)
  sizeDiagram(host)
}

/** What to say of a diagram that could not be drawn: what mermaid says first, not what it expected. */
export function diagramFault(err: unknown): string {
  const why = err instanceof Error ? err.message.split('\n')[0]!.replace(/[:.\s]+$/, '') : ''
  return why ? `Couldn’t draw the diagram: ${why}` : 'Couldn’t draw the diagram'
}
