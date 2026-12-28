/**
 * How the overview is narrowed, as a query: `?type=` to one type, `?touch=30` to those in touch
 * lately; empty when it is not. An organisation's page carries it too, for its sidebar's way back.
 */
export function narrowed(type: string | null, touched: boolean): string {
  const parts = [type !== null && `type=${encodeURIComponent(type)}`, touched && 'touch=30']
  const query = parts.filter(Boolean).join('&')
  return query && `?${query}`
}

/** The overview's address, narrowed. */
export const overviewHref = (type: string | null, touched: boolean): string =>
  `/organisations${narrowed(type, touched)}`

/** Whether an address narrows it to those in touch lately. */
export const isTouched = (params: URLSearchParams) => params.get('touch') === '30'
