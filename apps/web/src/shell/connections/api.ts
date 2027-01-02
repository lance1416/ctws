import {
  api,
  type Connection,
  CONNECTIONS_SHOWN,
  type ConnectBody,
  type ConnectionsResponse,
  type ObjectType,
  type RelationId,
  type UndoStep,
} from '@ctws/contracts'
import { type QueryClient, queryOptions } from '@tanstack/react-query'
import { call } from '../../platform/http/api'
import { keepingReplaced } from '../../platform/http/replaced'
import type { Endpoint } from '../links/api'
import { listPages } from '../lists'
import { webLinkKeys } from '../webLinks/api'

export const connectionKeys = {
  all: ['connections'] as const,
  of: (of: Endpoint) => ['connections', 'of', of.type, of.id] as const,
  kind: (of: Endpoint, kind: ObjectType, q: string) =>
    ['connections', 'kind', of.type, of.id, kind, { q }] as const,
  ids: (of: Endpoint) => ['connections', 'ids', of.type, of.id] as const,
  pair: (a: Endpoint, b: Endpoint) => ['connections', 'pair', a.type, a.id, b.type, b.id] as const,
}

/** What a connection made or taken away is waited for in: it can be an address among Web links. */
export const JOINED = [connectionKeys.all, webLinkKeys.all]

/** What a page shows as values of its own is not said again among its connections. */
const askedOf = ({ type, id }: Endpoint) => ({ type, id, own: 'without' as const })

/** Everything connected to a thing: each kind's total and its first few. */
export const connectionsQuery = (of: Endpoint) =>
  queryOptions({
    queryKey: connectionKeys.of(of),
    queryFn: ({ signal }): Promise<ConnectionsResponse> =>
      call(api.connections.of, { query: { ...askedOf(of), limit: CONNECTIONS_SHOWN } }, { signal }),
  })

/** Starts what a thing's page lists, before it is drawn. */
export const prefetchConnections = (qc: QueryClient, of: Endpoint) =>
  void qc.prefetchQuery(connectionsQuery(of))

/** How many of one kind come at a time. */
const PAGE = 50

/** One kind of them, all of it, a page at a time; `q` finds by name, by why and by role. */
export const kindOfConnectionsQuery = (of: Endpoint, kind: ObjectType, q: string) =>
  listPages(connectionKeys.kind(of, kind, q), async (cursor, signal) => {
    const read = await call(
      api.connections.of,
      { query: { ...askedOf(of), kind, limit: PAGE, ...(q ? { q } : {}), ...cursor } },
      { signal },
    )
    const group = read.groups.find((g) => g.type === kind)
    const items: Connection[] = group?.items ?? []
    return {
      items,
      total: group?.total ?? 0,
      all: group?.all ?? 0,
      past: group?.past ?? 0,
      page: read.page ?? { limit: PAGE, nextCursor: null },
    }
  })

/**
 * The ids of what a field or a link connects to a thing; of many of a kind, the latest. One that only
 * a text or a third thing connects can still be connected.
 */
export const connectedIdsQuery = ({ type, id }: Endpoint) =>
  queryOptions({
    queryKey: connectionKeys.ids({ type, id }),
    queryFn: async ({ signal }): Promise<readonly string[]> => {
      const { groups } = await call(api.connections.of, { query: { type, id } }, { signal })
      const all = await Promise.all(
        groups.map(async (g) => {
          if (g.items.length >= g.total) return g.items
          const query = { type, id, kind: g.type, limit: PAGE }
          return (await call(api.connections.of, { query }, { signal })).groups[0]?.items ?? []
        }),
      )
      return all
        .flat()
        .filter((c) => c.reasons.some((r) => r.how === 'field' || r.how === 'linked'))
        .map((c) => c.id)
    },
  })

/** How two things stand, asked before anything is written. */
export const pairQuery = (a: Endpoint, b: Endpoint) =>
  queryOptions({
    queryKey: connectionKeys.pair(a, b),
    queryFn: ({ signal }) =>
      call(
        api.connections.pair,
        { query: { type: a.type, id: a.id, withType: b.type, withId: b.id } },
        { signal },
      ),
  })

export const connect = (body: ConnectBody) => call(api.connections.connect, { body })

export const disconnect = (from: Endpoint, to: Endpoint) =>
  call(api.connections.disconnect, { body: { from: endOf(from), to: endOf(to) } })

export const undoConnection = (steps: UndoStep[]) => call(api.connections.undo, { body: { steps } })

/** The line of why on a link there is; null for none. */
export const sayWhy = (id: RelationId, note: string | null) =>
  keepingReplaced(lineKey(id), { note }, () =>
    call(api.relations.update, { params: { id }, body: { note } }),
  )
export const lineKey = (id: RelationId) => `relation:${id}`

/** The endpoint only: a subject carries its title too, which the server refuses. */
export const endOf = ({ type, id }: Endpoint): Endpoint => ({ type, id })
