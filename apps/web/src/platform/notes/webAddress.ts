/** The addresses a note may open: a page of the web, or a letter to write. */
const OPENED = new Set(['http:', 'https:', 'mailto:'])

/**
 * The address to follow, or null for one that opens nothing. Read as the browser reads it, which
 * drops the tabs and line ends that would hide a `javascript:`. One with no scheme is none: the read
 * view alone follows those that are the app's own.
 */
export function webAddress(address: string): string | null {
  try {
    const url = new URL(address)
    return OPENED.has(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

/** A page of the app, or a place in the note: a footnote's own links are these. */
const WITHIN = /^(?:#|\/(?![/\\]))/

/** Whether a link with this address is one, where a note is read. Any other is only its words. */
export const leads = (address: string) => webAddress(address) !== null || WITHIN.test(address)

/** A letter is written in another program: a tab opened for it would stay blank. */
export const isLetter = (address: string) => /^mailto:/i.test(address)
