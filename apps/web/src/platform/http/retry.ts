import { AccessEndedError } from './access'
import { ApiError, OutdatedPageError } from './api'
import { isOffline, NoAnswerError, OFFLINE_WHY } from './online'

/**
 * Whether a failed read is asked again: once, and only when asking again can help. A request that
 * never got an answer, a server error and a rate limit may pass; any other refusal is the answer.
 */
export function retryOnce(failureCount: number, error: unknown): boolean {
  if (failureCount >= 1) return false
  if (!(error instanceof ApiError)) return error instanceof NoAnswerError
  return error.status >= 500 || error.status === 429
}

/**
 * Why a write is not worth sending again, in the server's words: it refused it, or the page is
 * out of date, or there is no connection. Null when trying again may work, as it does once the
 * person has signed in again in front of the server.
 */
export function refusalText(error: unknown): string | null {
  if (error instanceof OutdatedPageError) return error.message
  if (error instanceof NoAnswerError && isOffline()) return OFFLINE_WHY
  if (!(error instanceof ApiError) || retryOnce(0, error)) return null
  return error.detail ?? error.message
}

/**
 * Whether a write that failed may have been carried out all the same. A refusal did nothing, nor
 * did a request that was stopped in front of the server; a server or a gateway that gave up, a line
 * that dropped and an answer this page cannot read say nothing of what was done. `offline`, there
 * was no connection when it was sent.
 */
export function mayHaveLanded(error: unknown, offline = false): boolean {
  if (error instanceof AccessEndedError) return false
  if (error instanceof ApiError) return error.status >= 500 || error.status === 408
  return error instanceof OutdatedPageError || !offline
}
