/**
 * How the people list is narrowed, as a query: `?circle=` to a circle, `?list=birthdays` to those
 * with one; empty when it is not. An address carries it to the next, for the sidebar beside it.
 */
export function narrowingOf(params: URLSearchParams): string {
  const circle = params.get('circle')
  const parts = [
    circle && `circle=${encodeURIComponent(circle)}`,
    params.get('list') === 'birthdays' && 'list=birthdays',
  ]
  const query = parts.filter(Boolean).join('&')
  return query && `?${query}`
}
