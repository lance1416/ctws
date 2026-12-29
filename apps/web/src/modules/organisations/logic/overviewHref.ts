/**
 * How the overview is narrowed, as a query: `?type=` to one type, `?touch=30` to those in touch
 * lately; empty when it is not. An organisation's page carries it too, for its sidebar's way back.
 */
export function narrowed(type: string | null, touched: boolean): string {
  // Written as the filters' own chips write it, so that one narrowing has one address.
  const query = new URLSearchParams({
    ...(type !== null && { type }),
    ...(touched && { touch: '30' }),
  }).toString()
  return query && `?${query}`
}

/** The overview's address, narrowed. */
export const overviewHref = (type: string | null, touched: boolean): string =>
  `/organisations${narrowed(type, touched)}`

/** The narrowing an address carries, to go on to the next address. */
export const narrowingOf = (params: URLSearchParams): string =>
  narrowed(params.get('type'), isTouched(params))

/** Whether an address narrows it to those in touch lately. */
export const isTouched = (params: URLSearchParams) => params.get('touch') === '30'
