import { isDeepStrictEqual } from 'node:util'
import type { ObjectType } from '@ctws/contracts'
import { and, desc, eq, sql } from 'drizzle-orm'
import { v7 as uuidv7 } from 'uuid'
import type { Tx } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'
import { events } from './tables'

/** The thing an event is about. */
export type Subject = { type: ObjectType; id: string }

type LogEvent = { subject: Subject; type: string; payload: unknown }

/**
 * The change log, for every kind of thing. It runs inside the caller's transaction, so a
 * rolled-back command leaves no trace. A command's events share its instant; their ids are
 * time-ordered, so `(occurred_at, id)` is the order they were written in.
 *
 * Each module names its own event types (`TASK_EVENT_TYPES` and the like) and keeps the payload
 * shapes beside them; the log stores whatever it is given.
 */
export function eventLog(q: Tx, ctx: Actor) {
  const row = (e: LogEvent) => ({
    id: uuidv7(),
    workspaceId: ctx.workspaceId,
    objectType: e.subject.type,
    objectId: e.subject.id,
    type: e.type,
    payload: e.payload,
    occurredAt: ctx.now,
  })
  return {
    async append(subject: Subject, type: string, payload: unknown): Promise<void> {
      await q.insert(events).values(row({ subject, type, payload }))
    },
    /**
     * One change made a little at a time, as writing saved as it goes: within `minutes` of the
     * thing's last event, if that was the same type, that one is carried on to `to` instead of
     * another being added. One carried back to what it started from changed nothing, and goes.
     * `which` tells apart events of one type: the field they are of.
     */
    async carryOn(
      subject: Subject,
      type: string,
      change: { from: unknown; to: unknown },
      minutes: number,
      which: { field?: string } = {},
    ): Promise<void> {
      const [last] = await q
        .select({
          id: events.id,
          type: events.type,
          occurredAt: events.occurredAt,
          payload: events.payload,
        })
        .from(events)
        .where(
          and(
            eq(events.workspaceId, ctx.workspaceId),
            eq(events.objectType, subject.type),
            eq(events.objectId, subject.id),
          ),
        )
        .orderBy(desc(events.occurredAt), desc(events.id))
        .limit(1)
      const since = last ? ctx.now.getTime() - last.occurredAt.getTime() : Infinity
      const { from, field } = (last?.payload ?? {}) as { from?: unknown; field?: unknown }
      const isSame = last?.type === type && field === which.field
      if (!last || !isSame || since > minutes * 60_000) {
        await q.insert(events).values(row({ subject, type, payload: { ...which, ...change } }))
        return
      }
      if (isDeepStrictEqual(from, change.to)) {
        await q.delete(events).where(eq(events.id, last.id))
        return
      }
      await q
        .update(events)
        .set({
          payload: sql`jsonb_set(${events.payload}, '{to}', ${JSON.stringify(change.to)}::jsonb)`,
          occurredAt: ctx.now,
        })
        .where(eq(events.id, last.id))
    },
    /** Several events in one insert, in the order given. */
    async appendAll(list: readonly LogEvent[]): Promise<void> {
      if (list.length > 0) await q.insert(events).values(list.map(row))
    },
  }
}
