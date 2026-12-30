/** The meetings module's namespace: `/meetings/…` in the app, `/api/v1/meetings/…` on the server. */
export const MEETINGS_ID = 'meetings'

/** One occurrence's page, or the series' next one without it. */
export const occurrencePath = (id: string, at: string | null) =>
  `/${MEETINGS_ID}/${id}${at ? `?${new URLSearchParams({ at })}` : ''}`

/** Handed to an occurrence's page: the line of its notes to open at, from 0. */
export type AtLine = { line?: number }

export const EARLIER = '#earlier'

/** One occurrence with the rest of its series: in the sidebar, or on its page where that is away. */
export const earlierPath = (id: string, at: string) =>
  `${occurrencePath(id, at)}&list=series${EARLIER}`
