import type { ObjectType, WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import { canComeBack } from './keep'
import type { Group, Kept, SavedRow } from './kept'
import { type End, keyOf, whichAreThere } from './things'

type EndsOf = (row: SavedRow) => readonly [End, End]

const end = (type: unknown, id: unknown): End => ({ type: type as ObjectType, id: String(id) })

/** The shell's own tables whose rows join two things. */
const SHELL_LINKS: Readonly<Record<string, EndsOf>> = {
  relations: (r) => [end(r.from_type, r.from_id), end(r.to_type, r.to_id)],
  unlinked_dismissed: (r) => [end(r.target_type, r.target_id), end(r.source_type, r.source_id)],
}

/** Those that a person made: the ones to tell of when they cannot be back yet. */
const isConnection = (table: string) => table !== 'unlinked_dismissed'

/** The delete that has each of these things, where it can still be undone. */
async function deletionsOf(
  tx: Tx,
  { workspaceId, now }: Actor,
  ends: readonly End[],
): Promise<ReadonlyMap<string, string>> {
  if (ends.length === 0) return new Map()
  const found = rowsOf(
    await tx.execute(sql`
      select t.object_type as type, t.object_id::text as id, d.id::text as "deletionId"
      from tombstones t join deletions d on d.id = t.deletion_id
      where t.workspace_id = ${workspaceId} and ${canComeBack(now)}
        and (t.object_type, t.object_id) in (select * from unnest(
          ${sql.param(ends.map((e) => e.type))}::text[], ${sql.param(ends.map((e) => e.id))}::uuid[]))`),
    z.object({ type: z.string(), id: z.string(), deletionId: z.string() }),
  )
  return new Map(found.map((f) => [`${f.type}:${f.id}`, f.deletionId]))
}

/** Adds rows to the copy of another delete, to go back with it. */
async function handTo(tx: Tx, workspaceId: WorkspaceId, id: string, groups: readonly Group[]) {
  await tx.execute(sql`
    update deletions
    set kept = jsonb_set(kept, '{rows}', (kept -> 'rows') || ${JSON.stringify(groups)}::jsonb)
    where id = ${id} and workspace_id = ${workspaceId}`)
}

/**
 * Takes out of `kept` the links that cannot be back, their other end being gone. Where that thing
 * can come back itself the link goes to its copy, and is back with it. A mention is not handed
 * over: it is read from the text again. Answers with how many connections wait so.
 */
export async function partLinks(
  tx: Tx,
  ctx: Actor,
  kept: Kept,
  ours: ReadonlySet<string>,
  ofKind: Readonly<Record<string, EndsOf>> = {},
): Promise<number> {
  const tables = { ...SHELL_LINKS, ...ofKind }
  const far = (ends: readonly [End, End]) => ends.filter((e) => !ours.has(keyOf(e)))
  const ends = kept.rows.flatMap((g) => {
    const endsOf = tables[g.table]
    return endsOf ? g.rows.flatMap((r) => far(endsOf(r))) : []
  })
  const there = await whichAreThere(tx, ctx.workspaceId, ends)
  const waiting = await deletionsOf(
    tx,
    ctx,
    ends.filter((e) => !there.has(keyOf(e))),
  )

  let missing = 0
  const handed = new Map<string, Group[]>()
  for (const g of kept.rows) {
    const endsOf = tables[g.table]
    if (!endsOf) continue
    const stay: SavedRow[] = []
    for (const row of g.rows) {
      const both = endsOf(row)
      const gone = far(both).find((e) => !there.has(keyOf(e)))
      // Two things merged into one since, which a link joined.
      if (keyOf(both[0]) === keyOf(both[1])) continue
      if (!gone) {
        stay.push(row)
        continue
      }
      const holder = waiting.get(keyOf(gone))
      if (!holder || row.origin === 'mention') continue
      if (isConnection(g.table)) missing += 1
      handed.set(holder, [...(handed.get(holder) ?? []), { ...g, rows: [row] }])
    }
    g.rows = stay
  }
  for (const [id, groups] of handed) await handTo(tx, ctx.workspaceId, id, groups)
  return missing
}
