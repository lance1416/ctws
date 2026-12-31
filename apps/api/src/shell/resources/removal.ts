import { type DeletedResponse, type ObjectType, type ResourceId, resourceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable, Tx } from '../../platform/db/client'
import { lockDeletions } from '../../platform/db/locks'
import { rowsOf } from '../../platform/db/raw'
import type { Actor } from '../../platform/db/scope'
import {
  filesDue,
  inACopy,
  keep,
  OwnerDeletedError,
  OwnerGoneError,
  type Restorable,
  type Restoring,
  rowsIn,
  type Told,
} from '../deletions'
import { eventLog } from '../events'
import { letGo } from '../files/service'
import type { LinkRegistry } from '../links/registry'
import { getResource, type Owner, resourceAt } from './store'
import type { Resource } from './tables'

/** Where the things that carry web links are kept. */
const TABLES: Record<ObjectType, string> = {
  project: 'projects',
  task: 'tasks',
  person: 'people',
  meeting: 'meetings',
  reading: 'reading_items',
  organisation: 'organisations',
  communication: 'communications',
  note: 'notes',
}

const ownerNow = async (registry: LinkRegistry, q: Queryable, ctx: Actor, owner: Owner) =>
  (await registry.of(owner.type).rows(q, ctx.workspaceId, { ids: [owner.id], limit: 1 }))[0]

const nameOf = (r: Resource) =>
  r.name ?? r.previewTitle ?? r.url.replace(/^https?:\/\/(www\.)?/i, '').replace(/\/$/, '')

/** A web link goes, with its pictures; both wait in the copy by which it comes back. */
export async function removeResource(
  registry: LinkRegistry,
  tx: Tx,
  ctx: Actor,
  id: ResourceId,
): Promise<DeletedResponse['undo']> {
  await lockDeletions(tx, ctx.workspaceId)
  const row = await getResource(tx, ctx.workspaceId, id)
  const owner = { type: row.ownerType, id: row.ownerId }
  const on = await ownerNow(registry, tx, ctx, owner)
  await eventLog(tx, ctx).append(owner, 'resource_removed', { url: row.url, name: row.name })
  const undo = await keep(
    tx,
    ctx,
    {
      type: 'resource',
      id,
      title: nameOf(row),
      facts: { in: on ? { type: owner.type, id: owner.id, title: on.title } : null },
      rows: [{ table: 'resources', where: sql`t.id = ${id}` }],
    },
    {
      rows: [],
      changed: [],
      files: sql`
        select f.id from resources r cross join lateral (values (r.icon_id), (r.image_id)) as f(id)
        where r.id = ${id} and f.id is not null`,
    },
  )
  await letGo(tx, filesDue(undo), [row.iconId, row.imageId])
  await tx.execute(sql`delete from resources where id = ${id}`)
  return undo
}

/** How a deleted web link comes back, onto the page it was on. */
export const resourceRestorable = (registry: LinkRegistry): Restorable => ({
  type: 'resource',
  place: (tx, ctx, what) => place(registry, tx, ctx, what),
  // Logged as added again, which takes the line of its removal back where that is still fresh.
  settle: async (tx, ctx, { id, kept }) => {
    // One that was added again since is logged already.
    if (rowsIn(kept.rows, 'resources').length === 0) return {}
    const row = await getResource(tx, ctx.workspaceId, resourceId.parse(id))
    const owner = { type: row.ownerType, id: row.ownerId }
    await eventLog(tx, ctx).append(owner, 'resource_added', { url: row.url, name: row.name })
    return {}
  },
  present: async (q, workspaceId, id) => {
    const row = await getResource(q, workspaceId, resourceId.parse(id)).catch(() => null)
    if (!row) return null
    const ctx = { workspaceId, now: new Date(0) }
    const on = await ownerNow(registry, q, ctx, { type: row.ownerType, id: row.ownerId })
    return {
      title: nameOf(row),
      in: on ? { type: row.ownerType, id: row.ownerId, title: on.title } : null,
      archived: false,
    }
  },
})

async function place(
  registry: LinkRegistry,
  tx: Tx,
  ctx: Actor,
  { id, kept }: Restoring,
): Promise<Told> {
  const saved = rowsIn(kept.rows, 'resources').find((r) => r.id === id)!
  const owner = { type: saved.owner_type as ObjectType, id: String(saved.owner_id) }
  if (!(await ownerNow(registry, tx, ctx, owner))) await refuseWithout(tx, ctx, owner)
  // The same address added again since is this link: there once, under the id it had.
  const twin = await resourceAt(tx, owner, String(saved.url), [owner.id])
  if (twin) {
    await tx.execute(sql`update resources set id = ${id} where id = ${twin.id}`)
    for (const group of kept.rows) {
      if (group.table === 'resources') group.rows = group.rows.filter((r) => r.id !== id)
    }
    return {}
  }
  if (saved.pinned_rank !== null) {
    const [taken] = rowsOf(
      await tx.execute(sql`
        select 1 as taken from resources
        where owner_type = ${owner.type} and owner_id = ${owner.id}
          and pinned_rank = ${Number(saved.pinned_rank)}`),
      z.object({ taken: z.number() }),
    )
    if (taken) saved.pinned_rank = null
  }
  return {}
}

async function refuseWithout(tx: Tx, ctx: Actor, owner: Owner): Promise<never> {
  if (await inACopy(tx, ctx, { table: TABLES[owner.type], id: owner.id })) {
    const [gone] = rowsOf(
      await tx.execute(sql`
        select title from tombstones
        where workspace_id = ${ctx.workspaceId} and object_type = ${owner.type}
          and object_id = ${owner.id}`),
      z.object({ title: z.string() }),
    )
    // A note can be empty, and then has no name to be called by.
    throw new OwnerDeletedError(`Restore ${gone!.title || 'the page it was on'} first.`)
  }
  throw new OwnerGoneError('The page it was on is gone.')
}
