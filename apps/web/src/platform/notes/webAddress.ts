/** The addresses a note may open: a page of the web, or a letter to write. */
const OPENED = new Set(['http:', 'https:', 'mailto:'])

/**
 * The address to follow, or null for one that opens nothing. Read as the browser reads it, which
 * drops the tabs and line ends that would hide a `javascript:`; the read view keeps such an address
 * off its links too. One with no scheme goes nowhere: it would be a page of this app.
 */
export function webAddress(address: string): string | null {
  try {
    const url = new URL(address)
    return OPENED.has(url.protocol) ? url.href : null
  } catch {
    return null
  }
}
