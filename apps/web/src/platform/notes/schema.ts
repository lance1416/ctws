import { defaultSchema, type Options as SanitizeSchema } from 'rehype-sanitize'
import type { Node } from './outsidePictures'

/**
 * The allowlist for rendered notes: GitHub's `defaultSchema`, unwidened. Raw HTML never reaches it
 * (there is no `rehype-raw`); it runs before KaTeX, which typesets with `trust: false`.
 */
export const noteSchema: SanitizeSchema = {
  ...defaultSchema,
  // A mention's address survives, to be drawn as a chip: `NoteMarkdown` never makes it a
  // link, so it cannot be followed.
  protocols: {
    ...defaultSchema.protocols,
    href: [...(defaultSchema.protocols?.href ?? []), 'ctws'],
  },
  // Dropped with their text: an element merely missing from `tagNames` is unwrapped, which would
  // print a `<style>`'s CSS as prose.
  strip: ['script', 'style', 'iframe', 'object', 'embed', 'template', 'noscript'],
}

/**
 * Writes the scheme of a web or letter address in small letters, as the browser reads it. Runs
 * before the sanitiser, which knows a scheme by its exact letters and takes `HTTPS:` for a stranger.
 */
export const rehypeSmallSchemes = () =>
  function small(node: Node): void {
    for (const name of ['href', 'src']) {
      const address = node.properties?.[name]
      if (typeof address === 'string')
        node.properties![name] = address.replace(/^(?:https?|mailto):/i, (s) => s.toLowerCase())
    }
    node.children?.forEach(small)
  }
