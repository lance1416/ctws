/**
 * The circle the people are narrowed to, as a query; empty when there is none. An address carries
 * it to the next, for the sidebar beside it.
 */
export function narrowingOf(params: URLSearchParams): string {
  const circle = params.get('circle')
  return circle ? `?circle=${encodeURIComponent(circle)}` : ''
}
