/** The meetings module's namespace: `/meetings/…` in the app, `/api/v1/meetings/…` on the server. */
export const MEETINGS_ID = 'meetings'

/** One occurrence's page, or the series' next one without it. */
export const occurrencePath = (id: string, at: string | null) =>
  `/${MEETINGS_ID}/${id}${at ? `?${new URLSearchParams({ at })}` : ''}`
