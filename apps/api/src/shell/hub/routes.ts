import { api } from '@ctws/contracts'
import { joinReady, joinToday } from '@ctws/core'
import type { FastifyRequest } from 'fastify'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { on, serve } from '../../platform/http/serve'
import { daysUpTo } from '../../platform/zone'
import { actorOf, currentUser } from '../auth/authenticated'
import type { LinkRegistry } from '../links/registry'
import { everyReminder } from '../reminders'
import { type Asker, fromEach, fromTeams, rowsAt } from './join'
import type { HubSource } from './source'

const by =
  <T>(key: (row: T) => string) =>
  (a: T, b: T): number =>
    key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0

const later = by((row: { at: string }) => row.at)

/**
 * A person's own day: the private workspace joined with what is theirs in each team. Each read is
 * of one workspace, and they are joined here.
 */
export const hubRoutes: FastifyPluginAsyncZod<{
  registry: LinkRegistry
  source: HubSource
}> = async (app, { registry, source }) => {
  const askerOf = (req: FastifyRequest): Asker => ({
    home: actorOf(req),
    account: currentUser(req),
    teamsOn: app.env.teams,
  })

  serve(app, [
    on(api.hub.today, async (req) => {
      const lists = await fromEach(app.db, askerOf(req), async (q, at) =>
        rowsAt(at, await source.today(q, at)),
      )
      return { tasks: joinToday(lists.flat()) }
    }),

    on(api.hub.ready, async (req) => {
      const lists = await fromEach(app.db, askerOf(req), async (q, at) =>
        rowsAt(at, await source.ready(q, at)),
      )
      return { tasks: joinReady(lists.flat()) }
    }),

    on(api.hub.calendar, async (req) => {
      const lists = await fromEach(app.db, askerOf(req), async (q, at) => ({
        tasks: rowsAt(at, await source.tasks(q, at, req.query)),
        meetings: rowsAt(at, await source.meetings(q, at, req.query)),
      }))
      // A sort keeps the order of each workspace inside a day, and at one instant.
      return {
        tasks: lists.flatMap((l) => l.tasks).sort(by((e) => e.day)),
        meetings: lists.flatMap((l) => l.meetings).sort(by((e) => e.startsAt ?? '')),
      }
    }),

    on(api.hub.reminders, async (req) => {
      const lists = await fromEach(app.db, askerOf(req), async (q, at) =>
        rowsAt(at, await everyReminder(registry, q, at)),
      )
      return { reminders: lists.flat().sort(by((r) => `${r.onDay} ${r.createdAt}`)) }
    }),

    on(api.hub.finished, async (req) => {
      const lists = await fromTeams(app.db, askerOf(req), async (q, at) => {
        const work = await source.work(q, at, req.query)
        return {
          finished: rowsAt(at, work.finished),
          started: rowsAt(at, work.started),
          dropped: rowsAt(at, work.dropped),
          moved: rowsAt(at, work.moved),
        }
      })
      return {
        finished: lists.flatMap((l) => l.finished),
        started: lists.flatMap((l) => l.started),
        dropped: lists.flatMap((l) => l.dropped),
        moved: lists.flatMap((l) => l.moved),
      }
    }),

    on(api.hub.review, async (req) => {
      const { from, to } = req.query
      const lists = await fromTeams(app.db, askerOf(req), async (q, at) => {
        const { projects, stagesMoved } = await source.review(q, at, { from, to })
        const window = daysUpTo(from, to, at.zone, at.now)
        const noted = await source.noted(q, at, window)
        const attended = await source.attended(q, at, noted)
        return {
          projects: rowsAt(at, projects),
          stagesMoved: rowsAt(at, stagesMoved),
          held: await source.held(q, at, window),
          withNotes: noted.filter((id) => attended.has(id)).length,
        }
      })
      return {
        projects: lists.flatMap((l) => l.projects),
        stagesMoved: lists.flatMap((l) => l.stagesMoved).sort((a, b) => later(b, a)),
        meetingsHeld: lists.reduce((n, l) => n + l.held, 0),
        meetingsWithNotes: lists.reduce((n, l) => n + l.withNotes, 0),
      }
    }),

    on(api.hub.weeks, async (req) => {
      const lists = await fromEach(app.db, askerOf(req), async (q, at) =>
        rowsAt(at, await source.weeks(q, at)),
      )
      return { weeks: lists.flat() }
    }),
  ])
}
