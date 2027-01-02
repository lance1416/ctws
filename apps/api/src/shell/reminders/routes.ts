import { api, type CalendarEntry, type LinkCandidate } from '@ctws/contracts'
import type { FastifyPluginAsyncZod } from 'fastify-type-provider-zod'
import type { Queryable } from '../../platform/db/client'
import type { Actor, Reader } from '../../platform/db/scope'
import { lockDeletions } from '../../platform/db/locks'
import { DomainError, NotFound } from '../../platform/errors'
import { on, serve } from '../../platform/http/serve'
import { actorOf, todayOf } from '../auth/authenticated'
import { exists, idsOf } from '../links/read'
import type { LinkRegistry } from '../links/registry'
import { partWithHidden } from './lent'
import {
  dismissReminder,
  allReminders,
  reminderOf,
  remindersBetween,
  remindersDue,
  setReminder,
  type ReminderRow,
} from './store'

type Named = { row: ReminderRow; object: LinkCandidate }

/** The day chosen has gone by. */
class ReminderInThePast extends DomainError {
  constructor() {
    super('unprocessable', {
      type: 'urn:ctws:problem:reminder-in-the-past',
      title: 'Pick today or a day to come.',
    })
  }
}

/**
 * The things the reminders are on, named as links to them are, one batch a kind. A reminder whose
 * thing the workspace no longer sees is left out: it went with the thing, or is about to.
 */
async function named(
  registry: LinkRegistry,
  q: Queryable,
  reader: Reader,
  rows: readonly ReminderRow[],
): Promise<Named[]> {
  const kinds = [...new Set(rows.map((r) => r.objectType))]
  const found = new Map<string, LinkCandidate>()
  for (const type of kinds) {
    const ids = rows.filter((r) => r.objectType === type).map((r) => r.objectId)
    const things = await registry.of(type).rows(q, reader, { ids, limit: ids.length })
    for (const t of things) found.set(`${type}:${t.id}`, t)
  }
  return rows.flatMap((row) => {
    const object = found.get(`${row.objectType}:${row.objectId}`)
    return object ? [{ row, object }] : []
  })
}

const toResponse = ({ row, object }: Named) => ({
  object,
  onDay: row.onDay,
  why: row.why,
  createdAt: row.createdAt.toISOString(),
})

const toCalendarEntry = ({ row, object }: Named): CalendarEntry => ({
  type: row.objectType,
  id: row.objectId,
  kind: 'reminder',
  recurrenceId: null,
  day: row.onDay,
  title: object.title,
  startsAt: null,
  endsAt: null,
  timeZone: null,
  turns: null,
  joinUrl: null,
  assignee: null,
  members: null,
  done: false,
  repeats: false,
  projectId: null,
  projectName: null,
})

/** All of the person's reminders in this workspace, whose day has come or not. */
export async function everyReminder(registry: LinkRegistry, q: Queryable, ctx: Actor) {
  return (await named(registry, q, ctx, await allReminders(q, ctx))).map(toResponse)
}

/** Reminders hang on any kind of thing, so the shell owns them; the thing's module names it. */
export const reminderRoutes: FastifyPluginAsyncZod<{ registry: LinkRegistry }> = async (
  app,
  { registry },
) => {
  const put = async (
    ctx: Actor,
    thing: Parameters<typeof setReminder>[2],
    set: Parameters<typeof setReminder>[3],
  ) => {
    const [done] = await app.db.transaction(async (tx) => {
      // Before the thing is looked for: one whose delete is under way is gone after it.
      await lockDeletions(tx, ctx.workspaceId)
      if (!(await exists(registry, tx, ctx, thing))) throw new NotFound('Object')
      await partWithHidden(tx, ctx, thing, set)
      return named(registry, tx, ctx, [await setReminder(tx, ctx, thing, set)])
    })
    return toResponse(done!)
  }

  serve(app, [
    on(api.reminders.list, async (req) => ({
      reminders: await everyReminder(registry, app.db, actorOf(req)),
    })),

    on(api.reminders.due, async (req) => {
      const ctx = actorOf(req)
      const rows = await remindersDue(app.db, ctx, todayOf(req))
      return { reminders: (await named(registry, app.db, ctx, rows)).map(toResponse) }
    }),

    on(api.reminders.calendar, async (req) => {
      const ctx = actorOf(req)
      const rows = await remindersBetween(app.db, ctx, req.query.from, req.query.to)
      return { entries: (await named(registry, app.db, ctx, rows)).map(toCalendarEntry) }
    }),

    on(api.reminders.of, async (req) => {
      const ctx = actorOf(req)
      if (!(await exists(registry, app.db, ctx, req.params))) throw new NotFound('Object')
      const ids = await idsOf(registry, app.db, ctx.workspaceId, req.params)
      const row = await reminderOf(app.db, ctx, req.params, ids)
      const [one] = row ? await named(registry, app.db, ctx, [row]) : []
      return { reminder: one ? toResponse(one) : null }
    }),

    on(api.reminders.set, async (req) => {
      // Today is fine, a day gone by is not: a reminder is for a day still to come.
      if (req.body.onDay < todayOf(req)) throw new ReminderInThePast()
      return put(actorOf(req), req.params, { onDay: req.body.onDay, why: req.body.why ?? null })
    }),

    on(api.reminders.restore, async (req) =>
      put(actorOf(req), req.params, {
        onDay: req.body.onDay,
        why: req.body.why ?? null,
        createdAt: new Date(req.body.createdAt),
      }),
    ),

    on(api.reminders.dismiss, async (req) => {
      const ctx = actorOf(req)
      await app.db.transaction(async (tx) => {
        await partWithHidden(tx, ctx, req.params, null)
        await dismissReminder(tx, ctx, req.params)
      })
    }),
  ])
}
