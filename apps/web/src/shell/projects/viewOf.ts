/** What a project's page is showing, in its address: the view, the board's columns and its Done. */
const VIEW = ['view', 'columns', 'done'] as const

/** That part of an address as a query, for a page that goes back to it (Edit project). */
export function viewOf(params: URLSearchParams): string {
  const kept = new URLSearchParams()
  for (const key of VIEW) {
    const value = params.get(key)
    if (value) kept.set(key, value)
  }
  return kept.size > 0 ? `?${kept}` : ''
}
