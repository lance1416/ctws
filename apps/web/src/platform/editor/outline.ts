import { headingWords } from './headingWords'

/** One heading of a note, as its outline lists it. */
export type Heading = {
  /** Its words, without its marks. */
  words: string
  /** How far in it is, from 1: counted from the note's highest, so a note of `##` starts at 1. */
  depth: 1 | 2 | 3 | 4
  /** Where its line starts in the text, each line end counted as one, for the jump to it. */
  offset: number
}

const ATX = /^ {0,3}(#{1,6})[ \t]+(.*?)(?:[ \t]+#+)?[ \t]*$/
const FENCE = /^ {0,3}(`{3,}|~{3,})/

/** The step a heading is drawn at: its level, `####` and below alike. */
const step = (level: number) => Math.min(4, level) as Heading['depth']

/** The step of a heading by its name in the syntax tree, `ATXHeading2`. */
export const headingStep = (name: string) => step(Number(name.at(-1)))

/** A note's `#` headings in order, those inside a code fence left out. */
export function outlineOf(text: string): Heading[] {
  const out: Heading[] = []
  let fence: string | null = null
  let offset = 0
  for (const line of text.split(/\r\n?|\n/)) {
    const opens = FENCE.exec(line)?.[1]
    if (fence) {
      if (opens && opens[0] === fence[0] && opens.length >= fence.length) fence = null
    } else if (opens) fence = opens
    else {
      const m = ATX.exec(line)
      const words = m && headingWords(m[2]!)
      if (m && words) out.push({ words, depth: step(m[1]!.length), offset })
    }
    offset += line.length + 1
  }
  const top = Math.min(...out.map((h) => h.depth))
  return out.map((h) => ({ ...h, depth: (h.depth - top + 1) as Heading['depth'] }))
}

/**
 * The section in sight: the first heading at or below where the top of what shows
 * of the note is, so a note scrolled to its top marks its first; past the last, the last.
 */
export function sectionInSight(headings: readonly Heading[], top: number): Heading | null {
  return headings.find((h) => h.offset >= top) ?? headings.at(-1) ?? null
}
