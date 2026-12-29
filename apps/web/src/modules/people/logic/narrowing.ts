/** How the sidebar's list is narrowed: to a circle, or to the birthdays. */
const NARROWS = ['circle', 'list']

/** The part of an address that says so, to go on to the next address; '' for none. */
export function narrowingOf(params: URLSearchParams): string {
  const kept = new URLSearchParams([...params].filter(([key]) => NARROWS.includes(key)))
  return kept.size > 0 ? `?${kept}` : ''
}
