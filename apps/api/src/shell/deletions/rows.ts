import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable, Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { ident } from '../../platform/db/sql'
import { editedAt } from '../../platform/db/time'
import { TooOldError } from './errors'
import type { Change, Group } from './kept'

/** The columns a table has now; none when there is no such table. */
async function columnsNow(q: Queryable, table: string): Promise<ReadonlySet<string>> {
  const found = rowsOf(
    await q.execute(sql`
      select attname as name from pg_attribute
      where attrelid = to_regclass(${table}) and attnum > 0 and not attisdropped`),
    z.object({ name: z.string() }),
  )
  return new Set(found.map((f) => f.name))
}

const pointer = z.object({
  /** What a delete of the row pointed at does here: `n` empties the columns, else the row goes. */
  ondelete: z.string(),
  target: z.string(),
  columns: z.array(z.string()),
  keys: z.array(z.string()),
})

/** The foreign keys of a table. */
async function pointersOf(q: Queryable, table: string) {
  return rowsOf(
    await q.execute(sql`
      select c.confdeltype::text as ondelete, r.relname as target,
        (select array_agg(a.attname::text order by k.n)
         from unnest(c.conkey) with ordinality k(num, n)
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = k.num) as columns,
        (select array_agg(a.attname::text order by k.n)
         from unnest(c.confkey) with ordinality k(num, n)
         join pg_attribute a on a.attrelid = c.confrelid and a.attnum = k.num) as keys
      from pg_constraint c join pg_class r on r.oid = c.confrelid
      where c.contype = 'f' and c.conrelid = to_regclass(${table})`),
    pointer,
  )
}

/**
 * Puts saved rows back in their table. What they point at may have gone since, and then they are
 * as that delete would have left them: the pointer empty, or the row gone. A column that is not
 * there any more means a migration without its step.
 */
export async function putBack(tx: Tx, { table, rows }: Group): Promise<void> {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  if (columns.length === 0) return
  const now = await columnsNow(tx, table)
  if (columns.some((c) => !now.has(c))) throw new TooOldError()

  const conditions: SQL[] = []
  const emptied = new Map<string, SQL>()
  for (const { ondelete, target, columns: from, keys } of await pointersOf(tx, table)) {
    if (from.some((c) => !columns.includes(c))) continue
    const isThere = sql`exists (select 1 from ${ident(target)} x where ${sql.join(
      from.map((c, i) => sql`x.${ident(keys[i]!)} = r.${ident(c)}`),
      sql` and `,
    )})`
    // The rows of one statement may point at each other.
    const isWithUs =
      target === table
        ? sql`(${sql.join(
            from.map((c) => sql`r.${ident(c)}`),
            sql`, `,
          )}) in (select ${sql.join(
            keys.map((k) => sql`b.${ident(k)}`),
            sql`, `,
          )} from batch b)`
        : sql`false`
    const points = sql`(${isThere} or ${isWithUs})`
    if (ondelete !== 'n') {
      const isNull = from.map((c) => sql`r.${ident(c)} is null`)
      conditions.push(sql`(${sql.join([...isNull, points], sql` or `)})`)
      continue
    }
    // The workspace is in the key to hold both rows to it, and is never what goes.
    for (const c of from.filter((c) => c !== 'workspace_id')) {
      emptied.set(c, sql`case when r.${ident(c)} is not null and ${points} then r.${ident(c)} end`)
    }
  }
  await tx.execute(sql`
    with batch as materialized (
      select * from jsonb_populate_recordset(null::${ident(table)}, ${JSON.stringify(rows)}::jsonb))
    insert into ${ident(table)} (${sql.join(columns.map(ident), sql`, `)})
    select ${sql.join(
      columns.map((c) => emptied.get(c) ?? sql`r.${ident(c)}`),
      sql`, `,
    )}
    from batch r
    ${conditions.length > 0 ? sql`where ${sql.join(conditions, sql` and `)}` : sql``}
    on conflict do nothing`)
}

/**
 * Sets back what the delete changed in rows that stay, where that is still as the delete left it:
 * a change somebody made since is not written over. Answers with how many of each table are back.
 */
export async function changeBack(
  tx: Tx,
  { workspaceId, now }: Actor,
  changes: readonly Change[],
): Promise<ReadonlyMap<string, number>> {
  const alike = new Map<string, Change[]>()
  for (const c of changes) {
    const key = JSON.stringify([c.table, Object.keys(c.was).sort(), c.edited])
    alike.set(key, [...(alike.get(key) ?? []), c])
  }
  const back = new Map<string, number>()
  for (const group of alike.values()) {
    const { table, was, edited } = group[0]!
    const columns = Object.keys(was)
    const has = await columnsNow(tx, table)
    if (columns.some((c) => !has.has(c))) throw new TooOldError()
    const done = await tx.execute(sql`
      update ${ident(table)} t set ${sql.join(
        [
          ...columns.map((c) => sql`${ident(c)} = r.${ident(c)}`),
          ...(edited ? [sql`updated_at = ${editedAt(now, sql`t.updated_at`)}`] : []),
        ],
        sql`, `,
      )}
      from jsonb_array_elements(${JSON.stringify(group)}::jsonb) e,
        lateral jsonb_populate_record(null::${ident(table)}, e -> 'was') r
      where t.id = (e ->> 'id')::uuid and t.workspace_id = ${workspaceId}
        and to_jsonb(t) @> (e -> 'now')`)
    back.set(table, (back.get(table) ?? 0) + (done.rowCount ?? 0))
  }
  return back
}
