import type { ObjectType } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { ident, sqlValues } from '../../platform/db/sql'
import type { Changing } from '../deletions/keep'
import type { Change, Kept } from '../deletions/kept'
import { handChanges, inACopy } from '../deletions/waits'
import { handOver } from './store'

/** The columns by which a web link and a connection say whose they are. */
const HELD = [
  ['resources', 'owner_id', sql`owner_type`],
  ['relations', 'from_id', sql`from_type`],
  ['relations', 'to_id', sql`to_type`],
] as const

/** Where the things that can hand over are. */
const TABLES = { communication: 'communications', meeting: 'meetings' } as const

const row = z.record(z.string(), z.unknown())

/** A reminder that a delete moved to what stays, for a restore to move back. */
const movedReminder = z.object({
  type: z.enum(['communication', 'meeting']),
  to: z.string(),
  /** Those of what went, as they were. */
  gone: z.array(row),
  /** What `to` had before, and what it was left with. */
  had: row.nullable(),
  left: row,
  /** Set once the restore of another has passed it on to this copy. */
  handed: z.boolean().optional(),
})
type MovedReminder = z.infer<typeof movedReminder>

async function remindersOf(tx: Tx, ctx: Actor, type: ObjectType, ids: readonly string[]) {
  const found = rowsOf(
    await tx.execute(sql`
      select to_jsonb(t) as row from reminders t
      where t.workspace_id = ${ctx.workspaceId} and t.object_type = ${type}
        and t.object_id in (${sqlValues(ids)})
      order by t.object_id for update`),
    z.object({ row }),
  )
  return found.map((f) => f.row)
}

/**
 * `handOver`, noting for the copy of the delete what it moved, so that a restore moves it back:
 * where it is still on the one it was given to, and a reminder where it is still as left there.
 */
export async function handOverNoting(
  tx: Tx,
  ctx: Actor,
  type: keyof typeof TABLES,
  goneIds: readonly string[],
  keptId: string,
): Promise<{ changed: Changing[]; reminder: MovedReminder | null }> {
  if (goneIds.length === 0) return { changed: [], reminder: null }
  const gone = await remindersOf(tx, ctx, type, goneIds)
  const [had] = await remindersOf(tx, ctx, type, [keptId])
  const changed: Changing[] = []
  for (const goneId of goneIds) {
    const before = await Promise.all(
      HELD.map(async ([table, column, of]) =>
        rowsOf(
          await tx.execute(sql`
            select id::text from ${ident(table)}
            where ${of} = ${type} and ${ident(column)} = ${goneId}`),
          z.object({ id: z.string() }),
        ).map((r) => r.id),
      ),
    )
    await handOver(tx, ctx, type, goneId, keptId)
    for (const [i, [table, column]] of HELD.entries()) {
      if (before[i]!.length === 0) continue
      changed.push({
        table,
        where: sql`t.id = any(${sql.param(before[i])}::uuid[]) and t.${ident(column)} = ${keptId}`,
        was: { [column]: goneId },
        now: { [column]: keptId },
      })
    }
  }
  if (gone.length === 0) return { changed, reminder: null }
  const [left] = await remindersOf(tx, ctx, type, [keptId])
  return { changed, reminder: { type, to: keptId, gone, had: had ?? null, left: left! } }
}

/** A change that changes nothing and carries a moved reminder in the copy. */
export const carrying = (table: string, id: string, reminder: MovedReminder | null): Changing => ({
  table,
  where: sql`t.id = ${id}`,
  now: { id },
  ...(reminder ? { was: { reminder } } : {}),
})

type Carried = { reminder: MovedReminder; change: Change }
const aside = new WeakMap<Kept, Carried[]>()

/**
 * For `place`: takes the moved reminders out of the changes of a copy, before they are set back.
 * The copy's own come first, then those that other restores passed on to it, in that order.
 */
export function setAsideReminders(kept: Kept): void {
  const found: Carried[] = []
  kept.changed = kept.changed.filter((change) => {
    const read = movedReminder.safeParse(change.was.reminder)
    if (!read.success) return true
    found.push({ reminder: read.data, change: { ...change, was: { ...change.was } } })
    // Its own stays, as the change of nothing that it rode on; one passed on goes whole.
    delete change.was.reminder
    return !read.data.handed
  })
  aside.set(kept, found)
}

/** For `settle`: moves them back, or on to the copy of what has to come back first. */
export async function giveRemindersBack(tx: Tx, ctx: Actor, kept: Kept): Promise<void> {
  /** Whose own reminder is not back yet, and in whose copy it waits. */
  const waiting = new Map<string, string>()
  for (const { reminder, change } of aside.get(kept) ?? []) {
    const table = TABLES[reminder.type]
    const there = async (id: string) => (await present(tx, ctx, table, [id])).length > 0
    const on = waiting.get(reminder.to) ?? ((await there(reminder.to)) ? null : reminder.to)
    if (on === null) {
      await giveBack(tx, ctx, reminder)
      continue
    }
    const to = { table, id: on }
    if (!(await inACopy(tx, ctx, to))) continue
    const passed = { ...change, was: { ...change.was, reminder: { ...reminder, handed: true } } }
    await handChanges(tx, ctx, [{ for: to, change: passed }])
    for (const gone of reminder.gone) waiting.set(String(gone.object_id), on)
  }
}

async function present(tx: Tx, ctx: Actor, table: string, ids: readonly string[]) {
  return rowsOf(
    await tx.execute(sql`
      select id::text from ${ident(table)}
      where workspace_id = ${ctx.workspaceId} and id in (${sqlValues(ids)})`),
    z.object({ id: z.string() }),
  ).map((r) => r.id)
}

/** Where it is still as the delete left it: one changed or finished since stays where it is. */
async function giveBack(tx: Tx, ctx: Actor, moved: MovedReminder) {
  const ids = moved.gone.map((r) => String(r.object_id))
  const back = await present(tx, ctx, TABLES[moved.type], ids)
  // One set on it since is the newer.
  if (back.length === 0 || (await remindersOf(tx, ctx, moved.type, back)).length > 0) return
  const asLeft = rowsOf(
    await tx.execute(sql`
      delete from reminders t
      where t.workspace_id = ${ctx.workspaceId} and t.object_type = ${moved.type}
        and t.object_id = ${moved.to} and to_jsonb(t) @> ${JSON.stringify(moved.left)}::jsonb
      returning 1 as gone`),
    z.object({ gone: z.number() }),
  )
  if (asLeft.length === 0) return
  const rows = [
    ...moved.gone.filter((r) => back.includes(String(r.object_id))),
    ...(moved.had ? [moved.had] : []),
  ]
  await tx.execute(sql`
    insert into reminders
    select * from jsonb_populate_recordset(null::reminders, ${JSON.stringify(rows)}::jsonb)`)
}
