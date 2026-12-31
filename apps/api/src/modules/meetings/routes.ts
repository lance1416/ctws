import { api } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import { on, serve } from '../../platform/http/serve'
import { actorOf, currentUser } from '../../shell/auth'
import type { LinkRegistry } from '../../shell/links'
import { contactsBefore } from './contacts'
import { everyMeeting } from './list'
import { toOccurrenceResponse, toSeriesResponse } from './mapper'
import {
  getMeeting,
  getOccurrence,
  listOccurrences,
  meetingEntries,
  seriesOccurrences,
} from './queries'
import { partsOf } from './parts'
import { rejoinSeries, takeBackChange } from './rejoin'
import {
  cancelMeeting,
  restoreOccurrence,
  continueSeries,
  createMeeting,
  updateOccurrence,
  updateSeries,
  lostBy,
} from './service'
import { windowFrom, windowOf } from './zone'

export const meetingRoutes: FastifyPluginAsyncZod<{ registry: LinkRegistry }> = async (
  app,
  { registry },
) => {
  serve(app, [
    on(api.meetings.all, async (req) => {
      const user = currentUser(req)
      return everyMeeting(app.db, user.workspaceId, req.query, app.clock(), user.timezone)
    }),

    on(api.meetings.list, async (req) => {
      const user = currentUser(req)
      const { rows, page } = await listOccurrences(
        app.db,
        user.workspaceId,
        windowOf(req.query.from, req.query.to, user.timezone),
        req.query,
      )
      return { meetings: rows.map(toOccurrenceResponse), page }
    }),

    on(api.meetings.calendar, async (req) => {
      const user = currentUser(req)
      const { rows, page } = await meetingEntries(
        app.db,
        user.workspaceId,
        req.query,
        user.timezone,
        req.query,
      )
      return { entries: rows, page }
    }),

    on(api.meetings.series, async (req) => {
      const { workspaceId } = currentUser(req)
      const series = await getMeeting(app.db, workspaceId, req.params.id)
      return toSeriesResponse(series, await partsOf(app.db, workspaceId, req.params.id))
    }),

    on(api.meetings.occurrences, async (req) => {
      const user = currentUser(req)
      const { rows, page } = await seriesOccurrences(
        app.db,
        user.workspaceId,
        req.params.id,
        windowFrom(req.query, user.timezone),
        req.query.order,
        req.query,
        req.query.parts === 'all',
        req.query.parts === 'all' && req.query.from === undefined,
      )
      return { occurrences: rows.map(toOccurrenceResponse), page }
    }),

    on(api.meetings.occurrence, async (req) => {
      const { id, recurrenceId } = req.params
      return toOccurrenceResponse(
        await getOccurrence(app.db, currentUser(req).workspaceId, id, recurrenceId),
      )
    }),

    on(api.meetings.contactsBefore, async (req) => {
      const { workspaceId, timezone } = currentUser(req)
      const { id, recurrenceId } = req.params
      const one = await getOccurrence(app.db, workspaceId, id, recurrenceId)
      const at = { now: app.clock(), timezone }
      return { contacts: await contactsBefore(registry, app.db, workspaceId, one, at) }
    }),

    on(api.meetings.create, async (req) =>
      toOccurrenceResponse(await createMeeting(app.db, actorOf(req), req.body)),
    ),

    on(api.meetings.update, async (req) => {
      const series = await updateSeries(app.db, actorOf(req), req.params.id, req.body)
      const parts = await partsOf(app.db, currentUser(req).workspaceId, req.params.id)
      return { ...toSeriesResponse(series, parts), change: series.change }
    }),

    on(api.meetings.updateOccurrence, async (req) => {
      const { id, recurrenceId } = req.params
      return toOccurrenceResponse(
        await updateOccurrence(app.db, actorOf(req), id, recurrenceId, req.body),
      )
    }),

    on(api.meetings.continueAs, async (req) => {
      const first = await continueSeries(app.db, actorOf(req), req.params.id, req.body)
      return { ...toOccurrenceResponse(first), change: first.change }
    }),

    on(api.meetings.lost, (req) =>
      lostBy(app.db, currentUser(req).workspaceId, req.params.id, req.body),
    ),

    on(api.meetings.rejoin, async (req) =>
      toOccurrenceResponse(await rejoinSeries(app.db, actorOf(req), req.params.id)),
    ),

    on(api.meetings.takeBack, async (req) => {
      const series = await takeBackChange(app.db, actorOf(req), req.params.id, req.body.change)
      return toSeriesResponse(
        series,
        await partsOf(app.db, currentUser(req).workspaceId, req.params.id),
      )
    }),

    on(api.meetings.cancel, async (req) => {
      const whole = req.query.parts === 'all'
      const actor = actorOf(req)
      return {
        undo: await cancelMeeting(app.db, actor, req.params.id, 'all', undefined, { whole }),
      }
    }),

    on(api.meetings.cancelOccurrence, async (req) => {
      const { id, recurrenceId } = req.params
      return { undo: await cancelMeeting(app.db, actorOf(req), id, 'one', recurrenceId) }
    }),

    on(api.meetings.restoreOccurrence, async (req) => {
      const { id, recurrenceId } = req.params
      const { workspaceId } = currentUser(req)
      await restoreOccurrence(app.db, actorOf(req), id, recurrenceId)
      return toOccurrenceResponse(await getOccurrence(app.db, workspaceId, id, recurrenceId))
    }),

    on(api.meetings.cancelFrom, async (req) => {
      const { from, held } = req.query
      const actor = actorOf(req)
      return {
        undo: await cancelMeeting(app.db, actor, req.params.id, 'following', from, { held }),
      }
    }),
  ])
}
