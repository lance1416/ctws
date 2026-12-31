import { type ObjectType, relationId } from '@ctws/contracts'
import { mentionsIn } from '@ctws/core'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { newId } from '../../platform/db/ids'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { ident } from '../../platform/db/sql'
import { instant } from '../../platform/db/time'
import type { SavedRow } from './kept'
import { type End, keyOf, whichAreThere } from './things'

/** Every text that can mention a thing: whose it is, where it is, and what its relations call it. */
const TEXTS = [
  ['note', 'notes', 'body', 'body'],
  ['task', 'tasks', 'notes', 'notes'],
  ['communication', 'communications', 'body', 'body'],
  ['person', 'people', 'note', 'note'],
  ['organisation', 'organisations', 'note', 'note'],
] as const satisfies readonly (readonly [ObjectType, string, string, string])[]

const IN_AN_ADDRESS = 'ctws://[a-z]+/([0-9a-fA-F-]{36})'

/** How many one insert adds. */
const AT_ONCE = 1000

/**
 * Relates things that are back by the mentions in the texts of now, in their own and in those of
 * others that name them: either may have been written since, and a relation by mention went when
 * the thing did. One there was before is back as it was. Nothing is logged: nobody wrote anything.
 */
export async function mentionAgain(
  tx: Tx,
  ctx: Actor,
  things: readonly End[],
  saved: readonly SavedRow[],
): Promise<void> {
  const ours = new Set(things.map(keyOf))
  const ids = sql`any(${sql.param(things.map((t) => t.id))}::uuid[])`
  const texts = rowsOf(
    await tx.execute(
      sql.join(
        TEXTS.map(
          ([type, table, column, field]) => sql`
            select ${type}::text as type, t.id::text, ${field}::text as field,
              t.${ident(column)} as text
            from ${ident(table)} t
            where t.workspace_id = ${ctx.workspaceId} and strpos(t.${ident(column)}, 'ctws://') > 0
              and (t.id = ${ids} or exists (
                select 1 from regexp_matches(t.${ident(column)}, ${IN_AN_ADDRESS}, 'g') m
                where m[1] ~ '^[0-9a-fA-F]{8}(-[0-9a-fA-F]{4}){3}-[0-9a-fA-F]{12}$'
                  and m[1]::uuid = ${ids}))`,
        ),
        sql` union all `,
      ),
    ),
    z.object({
      type: z.enum(['note', 'task', 'communication', 'person', 'organisation']),
      id: z.string(),
      field: z.string(),
      text: z.string(),
    }),
  )
  const found = texts.flatMap((from) =>
    mentionsIn(from.text)
      .filter((to) => keyOf(to) !== keyOf(from) && (ours.has(keyOf(from)) || ours.has(keyOf(to))))
      .map((to) => ({ from, to })),
  )
  if (found.length === 0) return
  const there = await whichAreThere(
    tx,
    ctx.workspaceId,
    found.map((f) => f.to),
  )
  const edge = (r: SavedRow) =>
    JSON.stringify([r.from_type, r.from_id, r.to_type, r.to_id, r.field, r.excerpt])
  const before = new Map(saved.filter((r) => r.origin === 'mention').map((r) => [edge(r), r]))
  const rows = found
    .filter(({ to }) => there.has(keyOf(to)))
    .map(({ from, to }) => {
      const row = {
        from_type: from.type,
        from_id: from.id,
        to_type: to.type,
        to_id: to.id,
        field: from.field,
        excerpt: to.excerpt,
      }
      const had = before.get(edge(row))
      return { ...row, id: had?.id ?? newId(relationId), created_at: had?.created_at ?? null }
    })
  for (let i = 0; i < rows.length; i += AT_ONCE) {
    await tx.execute(sql`
      insert into relations
        (id, workspace_id, from_type, from_id, to_type, to_id, origin, field, excerpt, created_at)
      select r.id, ${ctx.workspaceId}, r.from_type, r.from_id, r.to_type, r.to_id, 'mention',
        r.field, r.excerpt, coalesce(r.created_at, ${instant(ctx.now)})
      from jsonb_populate_recordset(null::relations, ${JSON.stringify(
        rows.slice(i, i + AT_ONCE),
      )}::jsonb) r
      on conflict do nothing`)
  }
}
