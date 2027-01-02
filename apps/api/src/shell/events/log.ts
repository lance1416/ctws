import { isDeepStrictEqual } from 'node:util'
import type { ObjectType, UserId } from '@ctws/contracts'
import { and, desc, eq, gte, inArray, sql } from 'drizzle-orm'
import { v7 as uuidv7 } from 'uuid'
import type { Tx } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'
import { TAKEN_BACK_MS } from './standing'
import { events } from './tables'
import { sameMatter, undoes, undoneTypes } from './undoes'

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
    byId: ctx.by,
  })

  /** Whether the person who writes may take an event back: his own, or one that has nobody. */
  const isTheirs = ({ byId }: { byId: UserId | null }) => byId === null || byId === ctx.by

  /**
   * Leaves out the events that take back the newest of their kind, soon after it, and deletes
   * those: a change and its Undo are as if neither had happened. One of someone else stays, and
   * so does what puts it back: that is a change of its own.
   */
  async function standingOf(list: readonly LogEvent[]): Promise<LogEvent[]> {
    const asked = list.map(undoneTypes)
    const types = [...new Set(asked.flat())]
    if (types.length === 0) return [...list]
    const recent = await q
      .select({
        id: events.id,
        objectType: events.objectType,
        objectId: events.objectId,
        type: events.type,
        payload: events.payload,
        byId: events.byId,
      })
      .from(events)
      .where(
        and(
          eq(events.workspaceId, ctx.workspaceId),
          inArray(events.objectId, [
            ...new Set(list.flatMap((e, i) => (asked[i]!.length > 0 ? [e.subject.id] : []))),
          ]),
          inArray(events.type, types),
          gte(events.occurredAt, new Date(ctx.now.getTime() - TAKEN_BACK_MS)),
        ),
      )
      .orderBy(desc(events.occurredAt), desc(events.id))
    const gone = new Set<string>()
    const kept = list.filter((e, i) => {
      if (asked[i]!.length === 0) return true
      const last = recent.find(
        (r) =>
          !gone.has(r.id) &&
          r.objectType === e.subject.type &&
          r.objectId === e.subject.id &&
          sameMatter(e, r),
      )
      if (!last || !isTheirs(last) || !undoes(e, last)) return true
      gone.add(last.id)
      return false
    })
    if (gone.size > 0) await q.delete(events).where(inArray(events.id, [...gone]))
    return kept
  }

  const appendAll = async (list: readonly LogEvent[]): Promise<void> => {
    const kept = await standingOf(list)
    if (kept.length > 0) await q.insert(events).values(kept.map(row))
  }

  return {
    append: (subject: Subject, type: string, payload: unknown): Promise<void> =>
      appendAll([{ subject, type, payload }]),
    /**
     * One change made a little at a time, as writing saved as it goes: within `minutes` of the
     * thing's last event, if that was the same type and person, that one is carried on to `to`
     * instead of another being added. One carried back to what it started from changed nothing, and
     * goes.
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
          byId: events.byId,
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
      if (!last || !isSame || !isTheirs(last) || since > minutes * 60_000) {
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
    appendAll,
    /**
     * The same event of each of these things, in one statement however many they are. It takes back
     * nothing that was logged before it. The ids are made here as all others are: the clock of the
     * database may be behind, and they say the order.
     */
    async appendToEach(
      { type: objectType, ids }: { type: ObjectType; ids: readonly string[] },
      type: string,
      payload: object,
    ): Promise<void> {
      if (ids.length === 0) return
      await q.execute(sql`
        insert into events
          (id, workspace_id, object_type, object_id, type, payload, occurred_at, by_id)
        select thing.event_id, ${ctx.workspaceId}, ${objectType}, thing.id, ${type},
          ${JSON.stringify(payload)}::jsonb, ${ctx.now.toISOString()}::timestamptz, ${ctx.by}::uuid
        from unnest(${sql.param([...ids])}::uuid[], ${sql.param(ids.map(() => uuidv7()))}::uuid[])
          as thing(id, event_id)`)
    },
  }
}
