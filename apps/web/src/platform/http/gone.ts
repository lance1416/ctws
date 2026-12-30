import { ApiError } from './api'

/** Whether a failed read says the thing is no more. Any other failure says nothing about it. */
export const isGone = (error: unknown) => error instanceof ApiError && error.status === 404

/**
 * Whether a read has nothing to show: it failed with nothing read before, or what was read is gone.
 * A later one that failed leaves on the page what is there.
 */
export const isUnread = (read: { data: unknown; error: unknown }) =>
  read.error !== null && (read.data === undefined || isGone(read.error))

/** Not read yet, and not failed once: how high it will be is not known. */
export const isFirstRead = (q: { isLoading: boolean; failureCount: number }) =>
  q.isLoading && q.failureCount === 0
