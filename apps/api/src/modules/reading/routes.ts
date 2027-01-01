import { api, type PersonId, type ReadingItemResponse } from '@ctws/contracts'
import { avatarInitials, splitName } from '@ctws/core'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import type { Reader } from '../../platform/db/scope'
import type { Queryable } from '../../platform/db/client'
import { on, serve } from '../../platform/http/serve'
import { daysUpTo } from '../../platform/zone'
import { actorOf, currentUser, readerOf } from '../../shell/auth'
import type { LinkRegistry } from '../../shell/links'
import { namesOfDeleted } from '../../shell/tombstones'
import { type Recommender, toReadingItemResponse } from './mapper'
import {
  getReadingItem,
  listFinishedReading,
  listReadingItems,
  readingEntries,
  type ReadingItemRow,
  searchReadingItems,
} from './queries'
import {
  createReadingItem,
  type ReadingDeps,
  deleteReadingItem,
  updateReadingItem,
  withFetched,
} from './service'

/**
 * Adds a minute per account. A pasted link is fetched from its site, the API's one request out,
 * so a script cannot turn this into a way to aim it elsewhere. Thirty is far past anyone pasting
 * by hand.
 */
const ADDS_PER_MINUTE = 30

/** Who recommended each item, named by the people module, one deleted since by their tombstone. */
async function respond(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  rows: readonly ReadingItemRow[],
): Promise<ReadingItemResponse[]> {
  const { workspaceId } = reader
  const ids = [...new Set(rows.flatMap((r) => (r.recommendedBy ? [r.recommendedBy] : [])))]
  const names = new Map<PersonId, Recommender>()
  if (ids.length > 0) {
    for (const who of await registry.of('person').rows(q, reader, { ids, limit: ids.length })) {
      if (who.type !== 'person') continue
      const id = who.id as PersonId
      names.set(id, { id, name: who.title, initials: who.initials, avatarId: who.avatarId })
    }
    const left = ids.filter((id) => !names.has(id))
    for (const [gone, name] of await namesOfDeleted(q, workspaceId, 'person', left)) {
      const id = gone as PersonId
      const initials = avatarInitials(splitName(name))
      names.set(id, { id, name, initials, avatarId: null, deleted: true })
    }
  }
  return rows.map((r) => toReadingItemResponse(r, names))
}

export const readingRoutes =
  (deps: ReadingDeps): FastifyPluginAsyncZod<{ registry: LinkRegistry }> =>
  async (app, { registry }) => {
    const one = async (q: Queryable, reader: Reader, row: ReadingItemRow) =>
      (await respond(registry, q, reader, [row]))[0]!
    serve(app, [
      on(api.reading.list, async (req) => {
        const { workspaceId } = currentUser(req)
        const { view: _, unfiled, limit, cursor, ...filter } = req.query
        const { rows, ...said } = await listReadingItems(
          app.db,
          workspaceId,
          { ...filter, unfiled: unfiled === 'true' },
          { limit, cursor },
        )
        return { reading: await respond(registry, app.db, readerOf(req), rows), ...said }
      }),

      on(api.reading.finished, async (req) => {
        const { workspaceId, timezone } = currentUser(req)
        const { day } = req.query
        const window = daysUpTo(day, day, timezone, app.clock())
        const rows = await listFinishedReading(app.db, workspaceId, window)
        return { reading: await respond(registry, app.db, readerOf(req), rows) }
      }),

      on(api.reading.calendar, async (req) => ({
        entries: await readingEntries(app.db, currentUser(req).workspaceId, req.query),
      })),

      on(api.reading.search, async (req) => {
        const { workspaceId } = currentUser(req)
        const { rows, page } = await searchReadingItems(app.db, workspaceId, req.query.q, req.query)
        return { reading: await respond(registry, app.db, readerOf(req), rows), page }
      }),

      on(api.reading.get, async (req) => {
        const { workspaceId } = currentUser(req)
        return one(app.db, readerOf(req), await getReadingItem(app.db, workspaceId, req.params.id))
      }),

      on(
        api.reading.create,
        async (req) => {
          const actor = actorOf(req)
          const created = await createReadingItem(app.db, actor, req.body)
          const row = await withFetched(deps, app.db, actor.workspaceId, created)
          return one(app.db, actor, row)
        },
        {
          config: {
            rateLimit: {
              max: ADDS_PER_MINUTE,
              keyGenerator: (req) => `user:${currentUser(req).id}`,
            },
          },
        },
      ),

      on(api.reading.update, async (req) => {
        const actor = actorOf(req)
        const row = await updateReadingItem(registry, app.db, actor, req.params.id, req.body)
        return one(app.db, actor, row)
      }),

      on(api.reading.remove, async (req) => {
        return { undo: await deleteReadingItem(app.db, actorOf(req), req.params.id) }
      }),
    ])
  }
