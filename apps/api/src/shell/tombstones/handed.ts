import { isDeepStrictEqual } from 'node:util'
import type { ObjectType } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { ident, sqlValues } from '../../platform/db/sql'
import { canComeBack, type Changing, ofWorkspace } from '../deletions/keep'
import type { Change, Kept } from '../deletions/kept'
import type { Restoring } from '../deletions/kinds'
import { putBack } from '../deletions/rows'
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
export async function giveRemindersBack(
  tx: Tx,
  ctx: Actor,
  { id, kept }: Pick<Restoring, 'id' | 'kept'>,
): Promise<void> {
  /** Whose own reminder is not back yet, and in whose copy it waits. */
  const waiting = new Map<string, string>()
  const all = aside.get(kept) ?? []
  for (const [i, { reminder, change }] of all.entries()) {
    const table = TABLES[reminder.type]
    const there = async (id: string) => (await present(tx, ctx, table, [id])).length > 0
    const on = waiting.get(reminder.to) ?? ((await there(reminder.to)) ? null : reminder.to)
    if (on === null) {
      const next = [
        ...all.slice(i + 1).map((c) => ({ reminder: c.reminder })),
        ...(await waitingIn(tx, ctx, id)),
      ].filter((n) => n.reminder.to === reminder.to)
      await giveBack(tx, ctx, reminder, next, change.schema)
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

type Row = z.infer<typeof row>

const isAs = (now: Row, saved: Row) =>
  Object.entries(saved).every(([column, value]) => isDeepStrictEqual(now[column], value))

/** What `kept` is once these have been moved to it: the sum of `moveReminder`. */
function withMoved(kept: Row | null, to: string, gone: readonly Row[]): Row {
  return gone.reduce<Row | null>((r, g) => {
    if (!r) return { ...g, object_id: to }
    const [first, then] = String(g.on_day) < String(r.on_day) ? [g, r] : [r, g]
    return { ...r, on_day: first.on_day, why: first.why ?? then.why }
  }, kept)!
}

type Next = { reminder: MovedReminder; at?: { deletion: string; change: number } }

/** The reminders in the copies of other things than the one that is coming back, in order. */
async function waitingIn(tx: Tx, ctx: Actor, but: string): Promise<Next[]> {
  const found = rowsOf(
    await tx.execute(sql`
      select d.id::text as deletion, c.n::int - 1 as change, c.of -> 'was' -> 'reminder' as reminder
      from deletions d, jsonb_array_elements(d.kept -> 'changed') with ordinality c(of, n)
      where ${ofWorkspace(ctx.workspaceId)} and ${canComeBack(ctx.now)}
        and d.object_id <> ${but} and c.of -> 'was' ? 'reminder'
      order by d.id, c.n`),
    z.object({ deletion: z.string(), change: z.number(), reminder: movedReminder }),
  )
  return found.map(({ reminder, ...at }) => ({ reminder, at }))
}

/**
 * Where it is still as the deletes left it: one changed or finished since stays where it is.
 * Those moved to the same one after this, `next` in this restore and others in their copies, are
 * then as if this had never been there.
 */
async function giveBack(
  tx: Tx,
  ctx: Actor,
  moved: MovedReminder,
  next: readonly Next[],
  schema: number,
) {
  const ids = moved.gone.map((r) => String(r.object_id))
  const back = await present(tx, ctx, TABLES[moved.type], ids)
  // One set on it since is the newer.
  if (back.length === 0 || (await remindersOf(tx, ctx, moved.type, back)).length > 0) return

  const after: Next[] = []
  let left = moved.left
  for (const one of next) {
    if (!one.reminder.had || !isAs(one.reminder.had, left)) continue
    after.push(one)
    left = one.reminder.left
  }
  const [there] = await remindersOf(tx, ctx, moved.type, [moved.to])
  if (!there || !isAs(there, left)) return

  let stays = moved.had
  for (const { reminder, at } of after) {
    reminder.had = stays
    stays = reminder.left = withMoved(stays, moved.to, reminder.gone)
    if (!at) continue
    await tx.execute(sql`
      update deletions set kept = jsonb_set(kept,
        array['changed', ${String(at.change)}::text, 'was', 'reminder'],
        ${JSON.stringify(reminder)}::jsonb)
      where id = ${at.deletion} and workspace_id = ${ctx.workspaceId}`)
  }
  await tx.execute(sql`
    delete from reminders
    where workspace_id = ${ctx.workspaceId} and object_type = ${moved.type}
      and object_id = ${moved.to}`)
  const rows = moved.gone.filter((r) => back.includes(String(r.object_id)))
  for (const one of stays ? [...rows, stays] : rows) {
    await putBack(tx, { schema, table: 'reminders', rows: [one] }, false)
  }
}
