import { randomUUID } from 'node:crypto'
import type { Deletion, RestoredResponse } from '@ctws/contracts'
import type { Page, Route } from '@playwright/test'

/** What was deleted, as the server would answer it, for the states that real data seldom has. */
export type Gone = Partial<Omit<Deletion, 'in'>> & {
  type: Deletion['type']
  title: string
  in?: { type: Deletion['type']; title: string } | null
}
type Row = Omit<Deletion, 'in'> & { in: { type: string; id: string; title: string } | null }

const DAY = 86_400_000

export const PROBLEM = 'urn:ctws:problem:'

/** The answer that refuses. */
export const refuse = (route: Route, status: number, type: string, detail = 'No.') =>
  route.fulfill({
    status,
    contentType: 'application/problem+json',
    body: JSON.stringify({ type, title: 'Conflict', status, detail }),
  })

/**
 * Stands in for the server's list of deleted things. `rows` is what it holds now; `back` is what a
 * restore answers beside the thing's own name and place.
 */
export async function fakeTrash(page: Page, gone: readonly Gone[]) {
  const now = Date.now()
  const trash = {
    rows: gone.map(({ in: held, ...d }): Row => ({
      id: randomUUID() as Deletion['id'],
      objectId: randomUUID() as Deletion['objectId'],
      meeting: d.type === 'meeting' ? { span: 'once' } : null,
      message: null,
      square: null,
      color: null,
      tasks: 0,
      people: 0,
      by: null,
      daysLeft: 30,
      deletedAt: new Date(now - (30 - (d.daysLeft ?? 30)) * DAY).toISOString(),
      until: new Date(now + (d.daysLeft ?? 30) * DAY).toISOString(),
      ...d,
      in: held ? { ...held, id: randomUUID() } : null,
    })),
    back: {} as Partial<RestoredResponse>,
    /** Answers one write in place of the list. */
    next: null as ((route: Route) => Promise<void>) | null,
    writes: [] as string[],
  }
  await page.route(/\/api\/v1\/deletions(\/|\?|$)/, async (route) => {
    const request = route.request()
    const url = new URL(request.url())
    const id = url.pathname.split('/')[4]
    if (request.method() !== 'GET') {
      trash.writes.push(`${request.method()} ${url.pathname.slice(7)}${url.search}`)
      const { next } = trash
      trash.next = null
      if (next) return next(route)
    }
    const leave = () => (trash.rows = trash.rows.filter((r) => r.id !== id))
    if (request.method() === 'POST') {
      const row = trash.rows.find((r) => r.id === id)
      if (!row) return refuse(route, 404, 'about:blank', 'Not found')
      leave()
      const json: Record<string, unknown> = {
        type: row.type,
        objectId: row.objectId,
        title: row.title,
        in: row.in,
        archived: false,
        meeting: row.meeting,
        elsewhere: null,
        renamedFrom: null,
        repeatsNoMore: false,
        seriesStays: false,
        personLeft: null,
        leftElsewhere: 0,
        missingConnections: 0,
        ...trash.back,
      }
      return route.fulfill({ json })
    }
    if (request.method() === 'DELETE' && id) {
      leave()
      return route.fulfill({ status: 204 })
    }
    if (request.method() === 'DELETE') {
      const upTo = url.searchParams.get('upTo') ?? ''
      const stays = trash.rows.filter((r) => r.deletedAt > upTo)
      const count = trash.rows.length - stays.length
      trash.rows = stays
      return route.fulfill({ json: { count } })
    }
    const q = url.searchParams.get('q')?.toLocaleLowerCase() ?? ''
    const type = url.searchParams.get('type')
    const found = trash.rows.filter(
      (r) => r.title.toLocaleLowerCase().includes(q) && (!type || r.type === type),
    )
    const kinds = [...new Set(trash.rows.map((r) => r.type))]
    return route.fulfill({
      json: {
        deletions: found,
        total: found.length,
        all: trash.rows.length,
        newest: trash.rows[0]?.deletedAt ?? null,
        kinds: kinds.map((k) => ({
          type: k,
          count: trash.rows.filter((r) => r.type === k).length,
        })),
        people: [],
        page: { limit: 200, nextCursor: null },
      },
    })
  })
  return trash
}
