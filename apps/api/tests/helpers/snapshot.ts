import { sql } from 'drizzle-orm'
import type { Harness } from './harness'

/** When each row was last written: a restore that sets a value back counts as an edit. */
const STAMP = 'updated_at'

/**
 * Every row of every table but the copies themselves, without the edit stamps: what a delete and
 * its restore must leave as it was. A mention is made again from its text, under a new id.
 */
export async function everything(ctx: Pick<Harness, 'db'>) {
  const { rows: tables } = await ctx.db.execute(sql`
    select tablename from pg_tables
    where schemaname = 'public' and tablename <> 'deletions' order by 1`)
  const out: Record<string, string[]> = {}
  for (const { tablename } of tables as { tablename: string }[]) {
    const without =
      tablename === 'relations'
        ? `- '${STAMP}' - case when t.origin = 'mention' then 'id' else '' end`
        : `- '${STAMP}'`
    const { rows } = await ctx.db.execute(
      sql.raw(`select (to_jsonb(t) ${without})::text as row from ${tablename} t order by 1`),
    )
    if (rows.length > 0) out[tablename] = rows.map((r) => (r as { row: string }).row)
  }
  return out
}
