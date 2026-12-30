import { focusManager, type Query, type QueryClient } from '@tanstack/react-query'

/**
 * Coming back to the page reads what is on it again, but not what is on its way just then, whose
 * answer may be from before a change made elsewhere: that is read once more when it has ended. It
 * is not called back, so that however often one comes and goes, an answer comes.
 */
export function readAgainOnReturn(qc: QueryClient): void {
  const cache = qc.getQueryCache()
  const owed = new Set<Query>()
  focusManager.subscribe((isBack) => {
    if (!isBack) return
    for (const query of cache.findAll({ type: 'active', fetchStatus: 'fetching' })) owed.add(query)
  })
  cache.subscribe(({ type, query }) => {
    if (type === 'removed') owed.delete(query)
    if (!owed.has(query) || query.state.fetchStatus !== 'idle') return
    owed.delete(query)
    void qc.refetchQueries(
      { type: 'active', predicate: (q) => q === query },
      { cancelRefetch: false },
    )
  })
}
