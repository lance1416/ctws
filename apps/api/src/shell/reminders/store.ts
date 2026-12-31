import type { ObjectType, WorkspaceId } from '@ctws/contracts'
import { and, asc, inArray, between, eq, lte, sql } from 'drizzle-orm'
import type { Queryable } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'
import { reminders } from './tables'

type Thing = { type: ObjectType; id: string }
export type ReminderRow = typeof reminders.$inferSelect

const at = (workspaceId: WorkspaceId, thing: Thing) =>
  and(
    eq(reminders.workspaceId, workspaceId),
    eq(reminders.objectType, thing.type),
    eq(reminders.objectId, thing.id),
  )

/** Sets a thing's reminder, replacing the one it had: one a thing. */
export async function setReminder(
  q: Queryable,
  ctx: Actor,
  thing: Thing,
  set: { onDay: string; why: string | null; createdAt?: Date },
): Promise<ReminderRow> {
  const createdAt = set.createdAt ?? ctx.now
  const [row] = await q
    .insert(reminders)
    .values({
      workspaceId: ctx.workspaceId,
      objectType: thing.type,
      objectId: thing.id,
      onDay: set.onDay,
      why: set.why,
      createdAt,
    })
    .onConflictDoUpdate({
      target: [reminders.objectType, reminders.objectId],
      set: {
        onDay: set.onDay,
        why: set.why,
        createdAt,
        // Changed, it is the thing's own; set again as it is, nothing was changed.
        parts: sql`case when ${reminders.onDay} = ${set.onDay}::date
          and ${reminders.why} is not distinct from ${set.why}::text then ${reminders.parts} end`,
      },
    })
    .returning()
  return row!
}

export async function reminderOf(
  q: Queryable,
  workspaceId: WorkspaceId,
  thing: Thing,
  /** Every id of the one thing it is: the soonest of theirs is its. */
  ids: readonly string[] = [thing.id],
): Promise<ReminderRow | null> {
  const [row] = await q
    .select()
    .from(reminders)
    .where(
      and(
        eq(reminders.workspaceId, workspaceId),
        eq(reminders.objectType, thing.type),
        inArray(reminders.objectId, [...ids]),
      ),
    )
    .orderBy(asc(reminders.onDay), asc(reminders.createdAt))
    .limit(1)
  return row ?? null
}

export async function dismissReminder(
  q: Queryable,
  workspaceId: WorkspaceId,
  thing: Thing,
): Promise<void> {
  await q.delete(reminders).where(at(workspaceId, thing))
}

/** The day of the reminder on each thing of one kind that has one, by its id. */
export async function reminderDays(
  q: Queryable,
  workspaceId: WorkspaceId,
  type: ObjectType,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const rows = await q
    .select({ id: reminders.objectId, onDay: reminders.onDay })
    .from(reminders)
    .where(
      and(
        eq(reminders.workspaceId, workspaceId),
        eq(reminders.objectType, type),
        inArray(reminders.objectId, [...ids]),
      ),
    )
  return new Map(rows.map((r) => [r.id, r.onDay]))
}

/** Every reminder, oldest day first. */
export async function allReminders(q: Queryable, workspaceId: WorkspaceId): Promise<ReminderRow[]> {
  return q
    .select()
    .from(reminders)
    .where(eq(reminders.workspaceId, workspaceId))
    .orderBy(asc(reminders.onDay), asc(reminders.createdAt))
}

/** Every reminder whose day has come by `today`, oldest day first. */
export async function remindersDue(
  q: Queryable,
  workspaceId: WorkspaceId,
  today: string,
): Promise<ReminderRow[]> {
  return q
    .select()
    .from(reminders)
    .where(and(eq(reminders.workspaceId, workspaceId), lte(reminders.onDay, today)))
    .orderBy(asc(reminders.onDay), asc(reminders.createdAt))
}

/** The reminders that come up between two days, both included. */
export async function remindersBetween(
  q: Queryable,
  workspaceId: WorkspaceId,
  from: string,
  to: string,
): Promise<ReminderRow[]> {
  return q
    .select()
    .from(reminders)
    .where(and(eq(reminders.workspaceId, workspaceId), between(reminders.onDay, from, to)))
    .orderBy(asc(reminders.onDay), asc(reminders.createdAt))
}
