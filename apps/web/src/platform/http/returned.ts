import {
  CancelledError,
  focusManager,
  type Query,
  type QueryCacheNotifyEvent,
  type QueryClient,
} from '@tanstack/react-query'

/** Whether a read was answered or failed; not one called back, nor a value put in by a write. */
function hasEnded(event: QueryCacheNotifyEvent): boolean {
  if (event.type !== 'updated') return false
  const { action } = event
  if (action.type === 'success') return !action.manual
  return action.type === 'error' && !(action.error instanceof CancelledError)
}

/**
 * Coming back to the page reads what is on it again, but not what is on its way just then, whose
 * answer may be from before a change made elsewhere: that is read once more when it has ended. It
 * is not called back, so that however often one comes and goes, an answer comes. One that a write
 * calls back is the write's to read again: read here, it would go over what the write shows.
 */
export function readAgainOnReturn(qc: QueryClient): void {
  const cache = qc.getQueryCache()
  const owed = new Set<Query>()
  focusManager.subscribe((isBack) => {
    if (!isBack) return
    for (const query of cache.findAll({ type: 'active', fetchStatus: 'fetching' })) owed.add(query)
  })
  cache.subscribe((event) => {
    const { query } = event
    if (!owed.has(query)) return
    if (hasEnded(event)) {
      owed.delete(query)
      void qc.refetchQueries(
        { type: 'active', predicate: (q) => q === query },
        { cancelRefetch: false },
      )
    } else if (
      event.type === 'removed' ||
      // Called back: put back as it was, or failed with that.
      (event.type === 'updated' && query.state.fetchStatus === 'idle')
    )
      owed.delete(query)
  })
}
