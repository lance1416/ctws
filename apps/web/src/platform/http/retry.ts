import { ApiError, OutdatedPageError } from './api'
import { isOffline, NoAnswerError, OFFLINE_WHY } from './online'

/**
 * Whether a failed read is asked again: once, and only when asking again can help. A request that
 * never got an answer and a server error may pass; any other refusal is the answer. So is a rate limit,
 * which another request at once would only meet again.
 */
export function retryOnce(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) return false
  if (!(error instanceof ApiError)) return error instanceof NoAnswerError
  return error.status >= 500
}

/**
 * Why a write is not worth sending again, in the server's words: it refused it, or the page is
 * out of date, or there is no connection. Null when trying again may work.
 */
export function refusalText(error: unknown): string | null {
  if (error instanceof OutdatedPageError) return error.message
  if (error instanceof NoAnswerError && isOffline()) return OFFLINE_WHY
  if (!(error instanceof ApiError) || error.status === 429 || retryOnce(0, error)) return null
  return error.detail ?? error.message
}

/**
 * Whether a write that failed may have been carried out all the same. A refusal did nothing; a
 * server or a gateway that gave up, a line that dropped and an answer this page cannot read say
 * nothing of what was done. `offline`, there was no connection when it was sent.
 */
export function mayHaveLanded(error: unknown, offline = false): boolean {
  if (error instanceof ApiError) return error.status >= 500 || error.status === 408
  return error instanceof OutdatedPageError || !offline
}
