/** A website as it is read: the host and path, without the scheme or a trailing slash. */
export const siteWords = (url: string) => url.replace(/^https?:\/\//i, '').replace(/\/$/, '')

/** One typed without its scheme is read as https, as a browser's address bar does. */
export const siteTyped = (typed: string): string | null => {
  const t = typed.trim()
  if (t === '') return null
  return /^https?:\/\//i.test(t) ? t : `https://${t}`
}

/**
 * Where the website link may go: an http(s) address only. The server refuses any other on write,
 * but a row from before that rule is drawn as words, never as a link that could run script.
 */
export function safeHref(url: string): string | null {
  try {
    const parsed = new URL(url)
    return parsed.protocol === 'https:' || parsed.protocol === 'http:' ? parsed.href : null
  } catch {
    return null
  }
}
