import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable, Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { ident } from '../../platform/db/sql'
import { editedAt } from '../../platform/db/time'
import { TooOldError } from './errors'
import { canComeBack } from './keep'
import { type Change, changeSchema, type Group } from './kept'
import { upgraded } from './upgrades'
import { rowAt, type Waiting } from './waits'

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

const foreignKey = z.object({
  /** What a delete of the row pointed at does here: `n` empties the columns, else the row goes. */
  ondelete: z.string(),
  target: z.string(),
  columns: z.array(z.string()),
  keys: z.array(z.string()),
})
type ForeignKey = z.infer<typeof foreignKey>

/** The foreign keys of a table, of those whose columns are all in `columns`. */
async function pointersOf(q: Queryable, table: string, columns: readonly string[]) {
  const all = rowsOf(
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
    foreignKey,
  )
  return all.filter(
    (p) =>
      own(p) !== undefined && p.columns.every((c) => c === 'workspace_id' || columns.includes(c)),
  )
}

const isThere = ({ target, columns, keys }: ForeignKey, r: SQL) =>
  sql`exists (select 1 from ${ident(target)} x where ${sql.join(
    columns.map((c, i) => sql`x.${ident(keys[i]!)} = ${r}.${ident(c)}`),
    sql` and `,
  )})`

/** The one column that says which row: the workspace is in a key only to hold both rows to it. */
const own = ({ columns }: ForeignKey) => columns.find((c) => c !== 'workspace_id')

/**
 * Puts saved rows back in their table. What they point at may have gone since, and then they are
 * as that delete would have left them: the pointer empty, or the row gone. Answers with the
 * pointers it emptied. A column that is not there any more means a migration without its step.
 *
 * `unlessThere` is for links and marks, of which one made since is as good. Any other row whose
 * place is taken fails the restore: its kind must have put that right.
 */
export async function putBack(
  tx: Tx,
  { schema, table, rows }: Group,
  unlessThere: boolean,
): Promise<Waiting[]> {
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))]
  if (columns.length === 0) return []
  const now = await columnsNow(tx, table)
  if (columns.some((c) => !now.has(c))) throw new TooOldError()

  const conditions: SQL[] = []
  const emptied = new Map<string, SQL>()
  const lost: SQL[] = []
  for (const pointer of await pointersOf(tx, table, columns)) {
    const { ondelete, target, columns: from, keys } = pointer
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
    const points = sql`(${isThere(pointer, sql`r`)} or ${isWithUs})`
    if (ondelete !== 'n') {
      const isNull = from.map((c) => sql`r.${ident(c)} is null`)
      conditions.push(sql`(${sql.join([...isNull, points], sql` or `)})`)
      continue
    }
    const column = own(pointer)!
    const value = sql`r.${ident(column)}`
    emptied.set(column, sql`case when ${value} is not null and ${points} then ${value} end`)
    lost.push(sql`
      select r.id::text as id, ${column}::text as "column", ${target}::text as target,
        ${value}::text as value
      from batch r where ${value} is not null and not ${points}`)
  }
  const batch = sql`with batch as materialized (
    select * from jsonb_populate_recordset(null::${ident(table)}, ${JSON.stringify(rows)}::jsonb))`
  const pointers =
    lost.length === 0 || !now.has('id')
      ? []
      : rowsOf(
          await tx.execute(sql`${batch} ${sql.join(lost, sql` union all `)}`),
          z.object({ id: z.string(), column: z.string(), target: z.string(), value: z.string() }),
        )
  await tx.execute(sql`
    ${batch}
    insert into ${ident(table)} (${sql.join(columns.map(ident), sql`, `)})
    select ${sql.join(
      columns.map((c) => emptied.get(c) ?? sql`r.${ident(c)}`),
      sql`, `,
    )}
    from batch r
    ${conditions.length > 0 ? sql`where ${sql.join(conditions, sql` and `)}` : sql``}
    ${unlessThere ? sql`on conflict do nothing` : sql``}`)
  return pointers.map(({ id, column, target, value }) => ({
    for: { table: target, id: value },
    change: {
      schema,
      table,
      id,
      was: { [column]: value },
      now: { [column]: null },
      edited: false,
    },
  }))
}

/**
 * Sets back what a delete changed in rows that stay, where that is still as the delete left it:
 * a change somebody made since is not written over. One whose row, or what it points at, is not
 * there waits for that. Answers with those that wait, and with those that stay as they are now.
 */
export async function changeBack(
  tx: Tx,
  { workspaceId, now }: Actor,
  changes: readonly Change[],
): Promise<{ stayed: Change[]; waiting: Waiting[] }> {
  const alike = new Map<string, Change[]>()
  for (const c of changes) {
    const key = JSON.stringify([c.table, Object.keys(c.was).sort(), c.edited])
    alike.set(key, [...(alike.get(key) ?? []), c])
  }
  const stayed: Change[] = []
  const waiting: Waiting[] = []
  for (const group of alike.values()) {
    const { table, was, edited } = group[0]!
    const columns = Object.keys(was)
    const has = await columnsNow(tx, table)
    if (columns.some((c) => !has.has(c))) throw new TooOldError()
    const pointers = await pointersOf(tx, table, columns)
    const lacks = pointers.map(
      (p) => sql`
        when r.${ident(own(p)!)} is not null and not ${isThere(p, sql`w`)}
        then jsonb_build_object('table', ${p.target}::text, 'id', r.${ident(own(p)!)})`,
    )
    const all = rowsOf(
      await tx.execute(sql`
        select e.n::int - 1 as n, t.id is null or to_jsonb(t) @> (e.change -> 'now') as still,
          case when t.id is null
            then jsonb_build_object('table', ${table}::text, 'id', e.change ->> 'id')
            ${sql.join(lacks, sql` `)} end as lacks
        from jsonb_array_elements(${JSON.stringify(group)}::jsonb) with ordinality e(change, n)
        cross join lateral jsonb_populate_record(null::${ident(table)}, e.change -> 'was') r
        cross join lateral jsonb_populate_record(null::${ident(table)},
          (e.change -> 'was') || jsonb_build_object('workspace_id', ${workspaceId}::uuid)) w
        left join ${ident(table)} t
          on t.id = (e.change ->> 'id')::uuid and t.workspace_id = ${workspaceId}`),
      z.object({ n: z.number(), still: z.boolean(), lacks: rowAt.nullable() }),
    )
    stayed.push(...all.filter((f) => !f.still).map((f) => group[f.n]!))
    const found = all.filter((f) => f.still)
    waiting.push(...found.flatMap((f) => (f.lacks ? [{ for: f.lacks, change: group[f.n]! }] : [])))
    const ready = found.filter((f) => !f.lacks).map((f) => group[f.n]!)
    if (ready.length === 0) continue
    await tx.execute(sql`
      update ${ident(table)} t set ${sql.join(
        [
          ...columns.map((c) => sql`${ident(c)} = r.${ident(c)}`),
          ...(edited ? [sql`updated_at = ${editedAt(now, sql`t.updated_at`)}`] : []),
        ],
        sql`, `,
      )}
      from jsonb_array_elements(${JSON.stringify(ready)}::jsonb) e,
        lateral jsonb_populate_record(null::${ident(table)}, e -> 'was') r
      where t.id = (e ->> 'id')::uuid and t.workspace_id = ${workspaceId}
        and to_jsonb(t) @> (e -> 'now')`)
  }
  return { stayed, waiting }
}

/**
 * Sets back now what other deletes changed in these rows and would set back with their own things.
 * It stays in their copies, where it then no longer fits and does nothing.
 */
export async function bringBackWaiting(
  tx: Tx,
  ctx: Actor,
  table: string,
  ids: readonly string[],
): Promise<void> {
  const found = rowsOf(
    await tx.execute(sql`
      select c as change from deletions d, jsonb_array_elements(d.kept -> 'changed') c
      where d.workspace_id = ${ctx.workspaceId} and ${canComeBack(ctx.now)}
        and c ->> 'table' = ${table} and c ->> 'id' = any(${sql.param([...ids])}::text[])
      order by d.id desc`),
    z.object({ change: changeSchema }),
  )
  // The last first, by the ids, given under the lock: each fits what the one before has set back.
  for (const { change } of found) {
    await changeBack(
      tx,
      ctx,
      upgraded({ rows: [], changed: [change], made: [], files: [] }).changed,
    )
  }
}
