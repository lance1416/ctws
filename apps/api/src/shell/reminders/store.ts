import type { ObjectType } from '@ctws/contracts'
import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { columnShape, columnsOf, rowsOf } from '../../platform/db/raw'
import type { Actor, Reader } from '../../platform/db/scope'
import { ident } from '../../platform/db/sql'
import { instant } from '../../platform/db/time'
import { NotAMemberError } from '../auth/errors'
import { reminderTable, remindersOf } from './mine'
import { reminders } from './tables'

type Thing = { type: ObjectType; id: string }
export type ReminderRow = typeof reminders.$inferSelect

/** Those of a member have these columns too. */
const columns = columnsOf(reminders, 't')
const shape = z.object(columnShape(reminders))

/** The person's own, the oldest day first. */
async function mine(q: Queryable, ctx: Actor, which: SQL): Promise<ReminderRow[]> {
  const { table, his } = remindersOf(ctx)
  return rowsOf(
    await q.execute(sql`
      select ${columns} from ${ident(table)} t where ${his} and ${which}
      order by t.on_day, t.created_at`),
    shape,
  )
}

/**
 * Sets the person's reminder of a thing, replacing the one it had. The thing is one of `ctx`'s
 * workspace, as the caller has seen: the database does not hold a reminder to that.
 */
export async function setReminder(
  q: Queryable,
  ctx: Actor,
  thing: Thing,
  set: { onDay: string; why: string | null; createdAt?: Date },
): Promise<ReminderRow> {
  const { table, owner } = remindersOf(ctx)
  // Out of the team since the request began, there is nobody for it to be of.
  const isIn = ctx.isTeam
    ? sql`exists (
        select 1 from workspace_members where workspace_id = ${ctx.workspaceId}
          and user_id = ${ctx.by})`
    : sql`true`
  const [row] = rowsOf(
    await q.execute(sql`
      insert into ${ident(table)} as t (${sql.join(Object.keys(owner).map(ident), sql`, `)},
        object_type, object_id, on_day, why, created_at)
      select ${sql.join(
        Object.values(owner).map((id) => sql`${id}::uuid`),
        sql`, `,
      )}, ${thing.type}, ${thing.id}::uuid, ${set.onDay}::date, ${set.why}::text,
        ${instant(set.createdAt ?? ctx.now)}
      where ${isIn}
      on conflict (object_type, object_id${ctx.isTeam ? sql`, user_id` : sql``}) do update set
        on_day = excluded.on_day, why = excluded.why, created_at = excluded.created_at,
        -- Changed, it is the thing's own; set again as it is, nothing was changed.
        parts = case when t.on_day = excluded.on_day and t.why is not distinct from excluded.why
          then t.parts end
      returning ${columns}`),
    shape,
  )
  if (!row) throw new NotAMemberError()
  return row
}

export async function reminderOf(
  q: Queryable,
  ctx: Actor,
  thing: Thing,
  /** Every id of the one thing it is: the soonest of theirs is its. */
  ids: readonly string[] = [thing.id],
): Promise<ReminderRow | null> {
  const which = sql`t.object_type = ${thing.type} and t.object_id = any(${sql.param([...ids])}::uuid[])`
  return (await mine(q, ctx, which))[0] ?? null
}

/** Whether anybody has a reminder on the thing. */
export async function isReminded(
  q: Queryable,
  ctx: Pick<Reader, 'workspaceId' | 'isTeam'>,
  thing: Thing,
): Promise<boolean> {
  const { rows } = await q.execute(sql`
    select 1 from ${ident(reminderTable(ctx))} t where t.workspace_id = ${ctx.workspaceId}
      and t.object_type = ${thing.type} and t.object_id = ${thing.id} limit 1`)
  return rows.length > 0
}

export async function dismissReminder(q: Queryable, ctx: Actor, thing: Thing): Promise<void> {
  const { table, his } = remindersOf(ctx)
  await q.execute(sql`
    delete from ${ident(table)} t
    where ${his} and t.object_type = ${thing.type} and t.object_id = ${thing.id}`)
}

/** The day of the person's reminder on each thing of one kind that has one, by its id. */
export async function reminderDays(
  q: Queryable,
  ctx: Actor,
  type: ObjectType,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map()
  const which = sql`t.object_type = ${type} and t.object_id = any(${sql.param([...ids])}::uuid[])`
  return new Map((await mine(q, ctx, which)).map((r) => [r.objectId, r.onDay]))
}

/** Every reminder of the person, oldest day first. */
export const allReminders = (q: Queryable, ctx: Actor): Promise<ReminderRow[]> =>
  mine(q, ctx, sql`true`)

/** Every one whose day has come by `today`, oldest day first. */
export const remindersDue = (q: Queryable, ctx: Actor, today: string): Promise<ReminderRow[]> =>
  mine(q, ctx, sql`t.on_day <= ${today}::date`)

/** Those that come up between two days, both included. */
export const remindersBetween = (
  q: Queryable,
  ctx: Actor,
  from: string,
  to: string,
): Promise<ReminderRow[]> => mine(q, ctx, sql`t.on_day between ${from}::date and ${to}::date`)
