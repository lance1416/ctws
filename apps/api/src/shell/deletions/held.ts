import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { ident } from '../../platform/db/sql'
import { canComeBack, ofWorkspace } from './keep'
import {
  type Change,
  changeSchema,
  type Group,
  groupSchema,
  type Kept,
  type SavedRow,
} from './kept'
import { upgraded } from './upgrades'
import { handTo } from './waits'

/**
 * Takes out of the copies of other deletes than `own` the rows of a table with these ids, as the
 * database of now would have them.
 */
async function outOfCopies(
  tx: Tx,
  ctx: Actor,
  own: string,
  table: string,
  ids: readonly string[],
): Promise<Group[]> {
  if (ids.length === 0) return []
  const which = sql`any(${sql.param([...ids])}::text[])`
  const found = rowsOf(
    await tx.execute(sql`
      select d.id::text as deletion, jsonb_agg(jsonb_build_object('schema', g -> 'schema',
        'table', g -> 'table', 'rows', jsonb_build_array(r))) as groups
      from deletions d, jsonb_array_elements(d.kept -> 'rows') g,
        jsonb_array_elements(g -> 'rows') r
      where ${ofWorkspace(ctx.workspaceId)} and ${canComeBack(ctx.now)}
        and d.id <> ${own} and g ->> 'table' = ${table} and r ->> 'id' = ${which}
      group by d.id`),
    z.object({ deletion: z.string(), groups: z.array(groupSchema) }),
  )
  for (const { deletion } of found) {
    await tx.execute(sql`
      update deletions d set kept = jsonb_set(d.kept, '{rows}', (
        select jsonb_agg(case when g.of ->> 'table' = ${table} then jsonb_set(g.of, '{rows}', (
            select coalesce(jsonb_agg(r.row order by r.n), '[]')
            from jsonb_array_elements(g.of -> 'rows') with ordinality r(row, n)
            where r.row ->> 'id' <> all(${sql.param([...ids])}::text[])))
          else g.of end order by g.n)
        from jsonb_array_elements(d.kept -> 'rows') with ordinality g(of, n)))
      where d.id = ${deletion}`)
  }
  const rows = found.flatMap((f) => f.groups)
  return upgraded({ rows, changed: [], made: [], files: [] }).rows
}

/** The columns to set on each held row, by its table and its id. */
function heldIn(changed: readonly Change[]) {
  const tables = new Map<string, Map<string, SavedRow>>()
  for (const { table, id, was } of changed.filter((c) => c.held)) {
    const rows = tables.get(table) ?? new Map<string, SavedRow>()
    rows.set(id, { ...rows.get(id), ...was })
    tables.set(table, rows)
  }
  return tables
}

/** The held rows of the delete `own` that are in the copies of others, taken out of them. */
async function takeHeldRows(
  tx: Tx,
  ctx: Actor,
  own: string,
  changed: readonly Change[],
): Promise<Group[]> {
  const taken: Group[] = []
  for (const [table, held] of heldIn(changed)) {
    for (const group of await outOfCopies(tx, ctx, own, table, [...held.keys()])) {
      const rows = group.rows.map((r) => ({ ...r, ...held.get(String(r.id)) }))
      taken.push({ ...group, rows })
    }
  }
  return taken
}

/** The pictures of web links. */
const picturesIn = (groups: readonly Group[]) =>
  groups
    .flatMap((g) => g.rows.flatMap((r) => [r.icon_id, r.image_id]))
    .filter((f) => typeof f === 'string')

/**
 * Gives the things of a copy back the rows that were held for them, before its own rows go in. One
 * that somebody deleted since is not anywhere.
 */
export async function takeHeldBack(tx: Tx, ctx: Actor, own: string, kept: Kept): Promise<void> {
  for (const [table, held] of heldIn(kept.changed)) {
    for (const [id, was] of held) {
      await tx.execute(sql`
        update ${ident(table)} set ${sql.join(
          Object.entries(was).map(([c, value]) => sql`${ident(c)} = ${value}`),
          sql`, `,
        )}
        where id = ${id} and workspace_id = ${ctx.workspaceId}`)
    }
  }
  const groups = await takeHeldRows(tx, ctx, own, kept.changed)
  kept.rows.push(...groups)
  kept.files.push(...picturesIn(groups))
  kept.changed = kept.changed.filter((c) => !c.held)
}

const LENDS = sql`('communication', 'meeting')`

/**
 * Before these copies are gone for good: what they hold for things of other deletes goes to the
 * copies of those, to come back with them.
 */
export async function handOnHeld(tx: Tx, ctx: Actor, going: readonly string[]): Promise<void> {
  const ids = sql`any(${sql.param([...going])}::uuid[])`
  const stays = sql`${ofWorkspace(ctx.workspaceId)} and ${canComeBack(ctx.now)} and d.id <> all(
    ${sql.param([...going])}::uuid[])`
  const owners = rowsOf(
    await tx.execute(sql`
      with rows as materialized (
        select r ->> 'id' as id
        from deletions g, jsonb_array_elements(g.kept -> 'rows') t, jsonb_array_elements(t -> 'rows') r
        where g.id = ${ids} and g.object_type in ${LENDS}
          and t ->> 'table' in ('resources', 'relations'))
      select d.id::text as id, d.kept -> 'changed' as changed from deletions d
      where ${stays} and d.object_type in ${LENDS} and exists (
        select 1 from jsonb_array_elements(d.kept -> 'changed') c join rows on rows.id = c ->> 'id'
        where (c -> 'held')::boolean)`),
    z.object({ id: z.string(), changed: z.array(changeSchema) }),
  )
  for (const { id, changed } of owners) {
    const rows = await takeHeldRows(tx, ctx, id, changed)
    await handTo(tx, ctx, id, { rows })
    // The pictures are not due with the copy that goes.
    const files = JSON.stringify(picturesIn(rows))
    await tx.execute(sql`
      update deletions d set kept = jsonb_set(d.kept, '{files}', case when d.id = ${id}
        then (d.kept -> 'files') || ${files}::jsonb
        else (select coalesce(jsonb_agg(f), '[]') from jsonb_array_elements(d.kept -> 'files') f
          where not ${files}::jsonb @> f) end)
      where d.id = ${id} or d.id = ${ids}`)
  }

  const parts = rowsOf(
    await tx.execute(sql`
      select d.id::text as id, t -> 'schema' as schema, p as part
      from deletions g, jsonb_array_elements(g.kept -> 'rows') t,
        jsonb_array_elements(t -> 'rows') r,
        jsonb_array_elements(
          case jsonb_typeof(r -> 'parts') when 'array' then r -> 'parts' else '[]' end) p
        join tombstones s
          on s.object_type = p ->> 'object_type' and s.object_id = (p ->> 'object_id')::uuid
        join deletions d on d.id = s.deletion_id
      where g.id = ${ids} and t ->> 'table' = 'reminders' and ${stays}`),
    z.object({ id: z.string(), schema: z.number(), part: z.record(z.string(), z.unknown()) }),
  )
  for (const { id, schema, part } of parts) {
    await handTo(tx, ctx, id, { rows: [{ schema, table: 'reminders', rows: [part] }] })
  }
}
