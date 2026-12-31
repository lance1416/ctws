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

/**
 * Rows that stay and are about to get `now` in some columns; the table has an `id`. `was` is for
 * columns that this delete has changed already, and what they had before.
 */
export type Changing = RowsOf & {
  now: SavedRow
  was?: SavedRow
  edited?: boolean
  held?: boolean
}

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
  /** Files of its own that go, as `id`s: a person's photo. Those of its web links are known. */
  files?: SQL
}

/** The last moment to bring back what is deleted now: the end of the account's day 30 days on. */
async function lastMoment(q: Queryable, { workspaceId, now }: Actor): Promise<Date> {
  const zone = await zoneOf(q, workspaceId)
  const after = addDays(dayIn(now, zone), RESTORE_DAYS + 1)
  return new Date(instantOf(`${after}T00:00`, zone).getTime() - 1)
}

/** The number of the database's last migration, whichever version of the app writes. */
export const SCHEMA = sql`(select count(*)::int - 1 from drizzle.__drizzle_migrations)`

/** Locked as they are read: a save that is under way ends first, and is in the copy. */
const lockedRows = ({ table, where }: RowsOf) =>
  sql`(select t.* from ${ident(table)} t where ${where} for update)`

const partOf = (table: string, from: SQL) => sql`
  select jsonb_build_object('schema', ${SCHEMA}, 'table', ${table}::text, 'rows',
    coalesce(jsonb_agg(to_jsonb(t)), '[]')) as part
  from ${from} t`

const groupOf = (rows: RowsOf) => partOf(rows.table, lockedRows(rows))

/** The shell's own: nobody saves those of a thing whose row is locked. */
const shellGroupOf = ({ table, where }: RowsOf) =>
  partOf(table, sql`(select t.* from ${ident(table)} t where ${where})`)

const changesOf = ({ table, where, now, was = {}, edited = false, held = false }: Changing) => sql`
  select jsonb_build_object('schema', ${SCHEMA}, 'table', ${table}::text, 'id', t.id,
    'was', jsonb_build_object(${sql.join(
      Object.keys(now).map((column) => sql`${column}::text, t.${ident(column)}`),
      sql`, `,
    )}) || ${JSON.stringify(was)}::jsonb,
    'now', ${JSON.stringify(now)}::jsonb, 'edited', ${edited}::boolean, 'held', ${held}::boolean) as part
  from ${lockedRows({ table, where })} t`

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
        'rows', ${arrayOf([...entry.rows.map(groupOf), ...shell.rows.map(shellGroupOf)], some)},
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
