/** How a project's page is shown, by its address: which view, and the board's columns. */
const SHOWN = ['view', 'columns']

/** The part of an address that says so, for its edit page to carry there and back; '' for none. */
export function shownAs(params: URLSearchParams): string {
  const kept = new URLSearchParams([...params].filter(([key]) => SHOWN.includes(key)))
  return kept.size > 0 ? `?${kept}` : ''
}
