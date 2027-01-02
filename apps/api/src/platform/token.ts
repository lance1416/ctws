import { createHash, randomBytes } from 'node:crypto'

/**
 * A secret that opens something to whoever has it: a session, or a link that is sent. The
 * database keeps only its SHA-256, so a leaked table or backup opens nothing. A fast digest
 * suffices: the token is random, with nothing to guess.
 */

/** 32 random bytes, base64url. */
export const newToken = (): string => randomBytes(32).toString('base64url')

/** What is kept of a token, and what it is looked up by, as hex. */
export const digest = (token: string): string => createHash('sha256').update(token).digest('hex')
