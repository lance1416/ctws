import { createHash } from 'node:crypto'

/** A script written in the page itself, not one that names a file. */
const INLINE_SCRIPT = /<script\b(?![^>]*\ssrc=)[^>]*>(.*?)<\/script>/gs

/**
 * What the browser lets the page `shell` do. The only scripts are the server's own files and those
 * written in this very page, each named by its hash, so text that someone wrote can never run as
 * one. Styles may be inline, as formulas and diagrams set their own.
 */
export function pagePolicy(shell: string): string {
  const hashes = [...shell.matchAll(INLINE_SCRIPT)].map(
    ([, script]) => `'sha256-${createHash('sha256').update(script!).digest('base64')}'`,
  )
  return [
    "default-src 'none'",
    ['script-src', "'self'", ...hashes].join(' '),
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self'",
    "connect-src 'self'",
    "manifest-src 'self'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; ')
}

/**
 * On every answer, a refused one too: it is taken as the type it says, never guessed to be a
 * script, and where a link leads is not told which page it was on.
 */
export const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
}
