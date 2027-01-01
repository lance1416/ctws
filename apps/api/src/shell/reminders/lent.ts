import type { ObjectType } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { Actor, Moment } from '../../platform/db/scope'
import { sqlValues } from '../../platform/db/sql'
import { lockDeletions } from '../../platform/db/locks'
import { canComeBack, ofWorkspace, SCHEMA } from '../deletions/keep'
import type { SavedRow } from '../deletions/kept'
import { putBack } from '../deletions/rows'
import { handTo } from '../deletions/waits'

/**
 * A thing has one reminder. Where a message of a thread or a part of a series is deleted and others
 * of it stay, its reminder goes to one of those, and the two are one there: the sooner day. That
 * one keeps both as its `parts`, each with the thing it is of, so a restore takes its own out
 * whatever else was deleted or came back since, and the rest is summed again.
 */

/** The reminder of `holder` that these are together, or null for none. */
function madeOf(parts: readonly SavedRow[], holder: string): SavedRow | null {
  const [first] = parts
  if (!first) return null
  const byDay = parts.toSorted((a, b) => (String(a.on_day) < String(b.on_day) ? -1 : 1))
  return {
    ...first,
    object_id: holder,
    on_day: byDay[0]!.on_day,
    why: byDay.find((p) => p.why !== null)?.why ?? null,
    parts: parts.every((p) => p.object_id === holder) ? null : parts,
  }
}

/**
 * Its parts, or itself where it was given none. Parts that no longer make what it shows are old:
 * a version that does not know of them changed it, and it is the thing's own as it is.
 */
function partsOf({ parts, ...own }: SavedRow): SavedRow[] {
  const of = (parts as SavedRow[] | null | undefined) ?? []
  const made = madeOf(of, String(own.object_id))
  return made && made.on_day === own.on_day && made.why === own.why ? of : [own]
}

const saved = z.record(z.string(), z.unknown())

const put = async (tx: Tx, row: SavedRow) =>
  void (await putBack(tx, { schema: 0, table: 'reminders', rows: [row] }, false))

async function takeRows(tx: Tx, type: ObjectType, ids: readonly string[]): Promise<SavedRow[]> {
  return rowsOf(
    await tx.execute(sql`
      delete from reminders t where t.object_type = ${type} and t.object_id in (${sqlValues(ids)})
      returning to_jsonb(t) as row`),
    z.object({ row: saved }),
  ).map((r) => r.row)
}

/** Gives the reminder of a thing, with all it holds of others, to another. */
export async function lendReminder(
  tx: Tx,
  type: ObjectType,
  goneId: string,
  keptId: string,
): Promise<void> {
  const rows = await takeRows(tx, type, [goneId, keptId])
  const of = (id: string) => rows.filter((r) => r.object_id === id).flatMap(partsOf)
  const made = madeOf([...of(keptId), ...of(goneId)], keptId)
  if (made) await put(tx, made)
}

/**
 * Changes every reminder that holds a part of one of these things: those that show, and those in
 * the copies of what is deleted. `change` answers with the parts it has then.
 */
async function eachHolding(
  tx: Tx,
  ctx: Moment,
  type: ObjectType,
  ids: readonly string[],
  change: (parts: SavedRow[], holder: string, isDeleted: boolean) => SavedRow[],
): Promise<void> {
  if (ids.length === 0) return
  const given = sql`(select 1 from jsonb_array_elements(
      case jsonb_typeof(r.row -> 'parts') when 'array' then r.row -> 'parts' else '[]' end) p
    where p ->> 'object_id' in (${sqlValues(ids)})
      and p ->> 'object_id' <> r.row ->> 'object_id')`
  const showing = rowsOf(
    await tx.execute(sql`
      select r.row from (
        select to_jsonb(t) as row from reminders t
        where t.workspace_id = ${ctx.workspaceId} and t.object_type = ${type}
          and t.parts is not null for update) r
      where exists ${given}`),
    z.object({ row: saved }),
  )
  const next = (row: SavedRow, isDeleted: boolean) => {
    const holder = String(row.object_id)
    return madeOf(change(partsOf(row), holder, isDeleted), holder)
  }
  for (const { row } of showing) {
    await takeRows(tx, type, [String(row.object_id)])
    const now = next(row, false)
    if (now) await put(tx, now)
  }

  const copied = rowsOf(
    await tx.execute(sql`
      select d.id::text as deletion, g.n::int - 1 as at, g.of -> 'rows' as rows
      from deletions d, jsonb_array_elements(d.kept -> 'rows') with ordinality g(of, n)
      where ${ofWorkspace(ctx.workspaceId)} and ${canComeBack(ctx.now)}
        and d.object_type = ${type} and g.of ->> 'table' = 'reminders'
        and exists (
          select 1 from jsonb_array_elements(g.of -> 'rows') r(row) where exists ${given})`),
    z.object({ deletion: z.string(), at: z.number(), rows: z.array(saved) }),
  )
  for (const { deletion, at, rows } of copied) {
    const now = rows.flatMap((row) => next(row, true) ?? [])
    await tx.execute(sql`
      update deletions set kept = jsonb_set(kept, array['rows', ${String(at)}::text, 'rows'],
        ${JSON.stringify(now)}::jsonb)
      where id = ${deletion}`)
  }
}

/** Takes out what others hold of these things, and answers with it, each as its thing had it. */
async function takeLent(
  tx: Tx,
  ctx: Actor,
  type: ObjectType,
  ids: readonly string[],
): Promise<SavedRow[]> {
  const theirs = new Set(ids)
  const taken: SavedRow[] = []
  await eachHolding(tx, ctx, type, ids, (parts, holder) =>
    parts.filter((p) => {
      const isTheirs = p.object_id !== holder && theirs.has(String(p.object_id))
      if (isTheirs) taken.push(p)
      return !isTheirs
    }),
  )
  return taken
}

/** These things are back: each has its own reminder again. */
export async function takeRemindersBack(
  tx: Tx,
  ctx: Actor,
  type: ObjectType,
  ids: readonly string[],
): Promise<void> {
  for (const row of await takeLent(tx, ctx, type, ids)) await put(tx, row)
}

/**
 * These things are gone for good. One that shows a part of theirs goes on as it is. One that is
 * deleted itself comes back with its own reminder, or with theirs where it has none.
 */
export async function keepLent(
  tx: Tx,
  ctx: Moment,
  type: ObjectType,
  ids: readonly string[],
): Promise<void> {
  const gone = new Set(ids)
  await eachHolding(tx, ctx, type, ids, (parts, holder, isDeleted) => {
    const its = parts.filter((p) => p.object_id === holder)
    const theirs = parts.filter((p) => gone.has(String(p.object_id)))
    const rest = parts.filter((p) => !its.includes(p) && !theirs.includes(p))
    if (isDeleted && its.length > 0) return [...its, ...rest]
    const { parts: _, ...own } = madeOf([...its, ...theirs], holder)!
    return [own, ...rest]
  })
}

/** Puts a part into the copy of the thing it is of, to come back with that, where it still can. */
export async function sendHome(
  tx: Tx,
  ctx: Moment,
  part: SavedRow,
  { schema, but = [] }: { schema: number; but?: readonly string[] },
): Promise<void> {
  const [home] = rowsOf(
    await tx.execute(sql`
      select d.id::text as id from tombstones s join deletions d on d.id = s.deletion_id
      where s.object_type = ${part.object_type} and s.object_id = ${part.object_id}
        and ${ofWorkspace(ctx.workspaceId)} and ${canComeBack(ctx.now)}
        and d.id <> all(${sql.param([...but])}::uuid[])`),
    z.object({ id: z.string() }),
  )
  if (home) await handTo(tx, ctx, home.id, { rows: [{ schema, table: 'reminders', rows: [part] }] })
}

/**
 * Before a person changes a reminder, or is done with it: `next` is what they set. That is meant
 * for what they saw. A part of another thing whose words did not show goes home, or whose day did
 * not where it has no words.
 */
export async function partWithHidden(
  tx: Tx,
  ctx: Actor,
  { type, id }: { type: ObjectType; id: string },
  next: { onDay: string; why: string | null } | null,
): Promise<void> {
  await lockDeletions(tx, ctx.workspaceId)
  const [found] = rowsOf(
    await tx.execute(sql`
      select to_jsonb(t) as row, ${SCHEMA} as schema from reminders t
      where t.workspace_id = ${ctx.workspaceId} and t.object_type = ${type} and t.object_id = ${id}
        and t.parts is not null for update of t`),
    z.object({ row: saved, schema: z.number() }),
  )
  if (!found) return
  const { row, schema } = found
  if (next && next.onDay === row.on_day && next.why === row.why) return
  for (const part of partsOf(row)) {
    const isSeen = part.why === null ? part.on_day === row.on_day : part.why === row.why
    if (part.object_id !== id && !isSeen) await sendHome(tx, ctx, part, { schema })
  }
}
