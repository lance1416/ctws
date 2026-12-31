import {
  type DeletedKind,
  type DeletedResponse,
  deletionId,
  RESTORE_DAYS,
  type WorkspaceId,
} from '@ctws/contracts'
import { addDays, dayIn } from '@ctws/core'
import { sql, type SQL } from 'drizzle-orm'
import type { Queryable, Tx } from '../../platform/db/client'
import { newId } from '../../platform/db/ids'
import type { Actor } from '../../platform/db/scope'
import { ident } from '../../platform/db/sql'
import { instant } from '../../platform/db/time'
import { instantOf } from '../../platform/zone'
import { zoneOf } from '../auth/zone'
import type { SavedRow } from './kept'
import { deletions, type Facts } from './tables'

/** Rows to copy: those of `table`, named `t` in `where`. */
export type RowsOf = { table: string; where: SQL }

/** Rows that stay and are about to get `now` in some columns; the table has an `id`. */
export type Changing = RowsOf & { now: SavedRow; edited?: boolean }

/** What a delete says of itself, so that it can be undone. */
export type Entry = {
  type: DeletedKind
  id: string
  title: string
  facts?: Partial<Facts>
  /** The kind's own rows that go, in the order they go back. */
  rows: readonly RowsOf[]
  changed?: readonly Changing[]
  /** What this delete has just made. */
  made?: readonly RowsOf[]
}

/** The last moment to bring back what is deleted now: the end of the account's day 30 days on. */
async function lastMoment(q: Queryable, { workspaceId, now }: Actor): Promise<Date> {
  const zone = await zoneOf(q, workspaceId)
  const after = addDays(dayIn(now, zone), RESTORE_DAYS + 1)
  return new Date(instantOf(`${after}T00:00`, zone).getTime() - 1)
}

/** The number of the database's last migration, whichever version of the app writes. */
const SCHEMA = sql`(select count(*)::int - 1 from drizzle.__drizzle_migrations)`

const groupOf = ({ table, where }: RowsOf) => sql`
  select jsonb_build_object('schema', ${SCHEMA}, 'table', ${table}::text, 'rows',
    coalesce(jsonb_agg(to_jsonb(t)), '[]')) as part
  from ${ident(table)} t where ${where}`

const changesOf = ({ table, where, now, edited = false }: Changing) => sql`
  select jsonb_build_object('schema', ${SCHEMA}, 'table', ${table}::text, 'id', t.id,
    'was', jsonb_build_object(${sql.join(
      Object.keys(now).map((column) => sql`${column}::text, t.${ident(column)}`),
      sql`, `,
    )}),
    'now', ${JSON.stringify(now)}::jsonb, 'edited', ${edited}::boolean) as part
  from ${ident(table)} t where ${where}`

/** The parts in the order given, as one array; an empty table leaves none. */
const arrayOf = (parts: readonly SQL[], keep: SQL) =>
  parts.length === 0
    ? sql`'[]'::jsonb`
    : sql`(select coalesce(jsonb_agg(p.part order by p.n) filter (where ${keep}), '[]') from (${sql.join(
        parts.map((part, n) => sql`select ${n}::int as n, x.part from (${part}) x`),
        sql` union all `,
      )}) p)`

/**
 * Copies what a delete is about to take, in its transaction and before it takes anything: the
 * rows go from table to table inside the database, so none of their values is read or rounded
 * on the way. Answers with what brings it back.
 */
export async function keep(
  tx: Tx,
  ctx: Actor,
  entry: Entry,
  shell: { rows: readonly RowsOf[]; changed: readonly Changing[]; files: SQL },
): Promise<NonNullable<DeletedResponse['undo']>> {
  const id = newId(deletionId)
  const until = await lastMoment(tx, ctx)
  const facts: Facts = {
    in: null,
    meeting: null,
    message: null,
    square: null,
    tasks: 0,
    ...entry.facts,
  }
  const some = sql`p.part -> 'rows' <> '[]'`
  await tx.execute(sql`
    insert into ${deletions}
      (id, workspace_id, object_type, object_id, title, deleted_at, until, facts, kept)
    select ${id}, ${ctx.workspaceId}, ${entry.type}, ${entry.id}, ${entry.title},
      ${instant(ctx.now)}, ${instant(until)}, ${JSON.stringify(facts)}::jsonb,
      jsonb_build_object(
        'rows', ${arrayOf([...entry.rows, ...shell.rows].map(groupOf), some)},
        'changed', ${arrayOf([...(entry.changed ?? []), ...shell.changed].map(changesOf), sql`true`)},
        'made', ${arrayOf((entry.made ?? []).map(groupOf), some)},
        'files', (select coalesce(jsonb_agg(f.id), '[]') from (${shell.files}) f))`)
  return { deletionId: id, until: until.toISOString() }
}

/** When the files a kept delete let go of are due: a day after nothing can bring them back. */
export const filesDue = (undo: { until: string }): Date =>
  new Date(Date.parse(undo.until) + 86_400_000)

/** Whether an entry, `d`, can still be brought back. */
export const canComeBack = (now: Date): SQL =>
  sql`(d.kept is not null and d.restored_at is null and d.until >= ${instant(now)})`

/** Entries of one workspace, `d`. */
export const ofWorkspace = (workspaceId: WorkspaceId): SQL => sql`d.workspace_id = ${workspaceId}`
