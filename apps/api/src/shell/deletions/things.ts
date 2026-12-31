import type { ObjectType, WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { ident } from '../../platform/db/sql'

/** One thing at the end of a link. */
export type End = { type: ObjectType; id: string }

export const keyOf = (end: End): string => `${end.type}:${end.id}`

/** Where each kind is, and whether a deleted one of an old version left its row there. */
export const THINGS = [
  ['project', 'projects', true],
  ['task', 'tasks', true],
  ['person', 'people', true],
  ['meeting', 'meetings', true],
  ['reading', 'reading_items', true],
  ['organisation', 'organisations', false],
  ['communication', 'communications', false],
  ['note', 'notes', false],
] as const satisfies readonly (readonly [ObjectType, string, boolean])[]

/** The keys of those of `ends` that are there, in this workspace. */
export async function whichAreThere(
  q: Queryable,
  workspaceId: WorkspaceId,
  ends: readonly End[],
): Promise<ReadonlySet<string>> {
  if (ends.length === 0) return new Set()
  const found = rowsOf(
    await q.execute(sql`
      with asked as (
        select distinct * from unnest(
          ${sql.param(ends.map((e) => e.type))}::text[], ${sql.param(ends.map((e) => e.id))}::uuid[]
        ) as a(type, id))
      ${sql.join(
        THINGS.map(
          ([type, table, soft]) => sql`
            select a.type, a.id::text from asked a join ${ident(table)} t on t.id = a.id
            where a.type = ${type} and t.workspace_id = ${workspaceId}
              ${soft ? sql`and t.deleted_at is null` : sql``}`,
        ),
        sql` union all `,
      )}`),
    z.object({ type: z.string(), id: z.string() }),
  )
  return new Set(found.map((f) => `${f.type}:${f.id}`))
}

/** The table a kind's things are in. */
export const tableOf = (type: ObjectType): string => THINGS.find(([t]) => t === type)![1]
