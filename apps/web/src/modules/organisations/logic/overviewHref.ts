/** The overview's address, narrowed: `?type=` to one type, `?touch=30` to those in touch lately. */
export function overviewHref(type: string | null, touched: boolean): string {
  const parts = [type !== null && `type=${encodeURIComponent(type)}`, touched && 'touch=30']
  const query = parts.filter(Boolean).join('&')
  return query ? `/organisations?${query}` : '/organisations'
}

/** Whether an address narrows it to those in touch lately. */
export const isTouched = (params: URLSearchParams) => params.get('touch') === '30'
