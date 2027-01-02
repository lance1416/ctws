import {
  type ObjectType,
  type ResourceId,
  resourceId,
  type ResourceResponse,
  type UpdateResourceBody,
  type WorkspaceId,
} from '@ctws/contracts'
import { rankBetween, resourceLook, thingAddress } from '@ctws/core'
import { and, asc, desc, eq, gt, inArray, isNotNull, isNull, lt, ne } from 'drizzle-orm'
import type { Queryable, Tx } from '../../platform/db/client'
import { DomainError, NotFound } from '../../platform/errors'
import { newId } from '../../platform/db/ids'
import { lockFor } from '../../platform/db/locks'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { textMatches } from '../../platform/db/sql'
import { eventLog } from '../events'
import { letGo } from '../files/service'
import { projects } from '../projects/tables'
import { type Resource, resources } from './tables'

/** The things of a kind with a resource the text finds, by name, address or page title. */
export async function resourceMatches(
  q: Queryable,
  workspaceId: WorkspaceId,
  type: ObjectType,
  text: string,
): Promise<Map<string, string>> {
  const rows = await q
    .select()
    .from(resources)
    .where(
      within(
        scoped(resources, workspaceId),
        eq(resources.ownerType, type),
        textMatches(['resources.name', 'resources.url', 'resources.preview_title'], text),
      ),
    )
    .orderBy(asc(resources.rank), asc(resources.id))
  const out = new Map<string, string>()
  for (const r of rows) {
    if (out.has(r.ownerId)) continue
    out.set(r.ownerId, [r.name ?? r.previewTitle, r.url].filter(Boolean).join(' '))
  }
  return out
}

/** The thing a resource hangs on. */
export type Owner = { type: ObjectType; id: string }

/** A card read before stays while it is fetched again; a new address has none until then. */
function cardOf(r: Resource): ResourceResponse['preview'] {
  const card = {
    title: r.previewTitle,
    siteName: r.previewSite,
    iconId: r.iconId,
    imageId: r.imageId,
  }
  if (r.previewState === 'done') return card
  return r.previewState === 'pending' && Object.values(card).some(Boolean) ? card : null
}

/**
 * With fetching off every link is a plain one. Its row keeps what it was, waiting or read, for
 * when fetching is on.
 */
export const toResourceResponse = (
  r: Resource,
  { previews }: { previews: boolean },
): ResourceResponse => {
  return {
    id: r.id,
    owner: { type: r.ownerType, id: r.ownerId },
    url: r.url,
    name: r.name,
    rank: r.rank,
    pinnedRank: r.pinnedRank,
    preview: previews ? cardOf(r) : null,
    previewState: previews ? r.previewState : 'none',
    createdAt: r.createdAt.toISOString(),
  }
}

/** Only a project pins resources in its head. */
class OnlyProjectsPin extends DomainError {
  constructor() {
    super('unprocessable', { detail: 'only a project pins web links in its head' })
  }
}

/** The address is another of the same thing's resources. */
class AlreadyThere extends DomainError {
  constructor() {
    super('conflict', { detail: 'that address is already one of its web links' })
  }
}

/** The digit key is already taken by another resource of this project. */
class KeyTaken extends DomainError {
  constructor(rank: number) {
    super('conflict', { detail: `another resource is already pinned at ${rank}` })
  }
}

/** A drag named a neighbour that is not one of the same thing's resources. */
class NotANeighbour extends DomainError {
  constructor() {
    super('unprocessable', { detail: 'the neighbour is not one of the same thing’s web links' })
  }
}

/** A thing's resources in their order: as they were put, then as they were dragged. */
export async function resourcesOf(
  q: Queryable,
  workspaceId: WorkspaceId,
  owner: Owner,
  /** Every id of the owner, where one thing is several rows. */
  ids: string[] = [owner.id],
): Promise<Resource[]> {
  return q
    .select()
    .from(resources)
    .where(
      within(
        scoped(resources, workspaceId),
        eq(resources.ownerType, owner.type),
        inArray(resources.ownerId, ids),
      ),
    )
    .orderBy(asc(resources.rank), asc(resources.id))
}

/**
 * Each of `ids`' first GitHub pull request, as its label ("#418"): what a card on the board says of
 * its task. In the owners' own order of their resources; an owner with none is not a key.
 */
export async function pullRequestsOf(
  q: Queryable,
  workspaceId: WorkspaceId,
  type: ObjectType,
  ids: readonly string[],
): Promise<Map<string, string>> {
  const out = new Map<string, string>()
  if (ids.length === 0) return out
  const rows = await q
    .select({ ownerId: resources.ownerId, url: resources.url })
    .from(resources)
    .where(
      within(
        scoped(resources, workspaceId),
        eq(resources.ownerType, type),
        inArray(resources.ownerId, [...ids]),
      ),
    )
    .orderBy(asc(resources.rank), asc(resources.id))
  for (const r of rows) {
    if (out.has(r.ownerId)) continue
    const look = resourceLook(r.url)
    if (look.service === 'github-pr') out.set(r.ownerId, look.label)
  }
  return out
}

/**
 * What the projects still worked on pin in their heads: not an archived project's, nor a
 * deleted one's. In the projects' own order, then by digit.
 */
export async function pinnedOnActiveProjects(
  q: Queryable,
  workspaceId: WorkspaceId,
): Promise<Resource[]> {
  const rows = await q
    .select({ resource: resources })
    .from(resources)
    .innerJoin(
      projects,
      and(eq(projects.workspaceId, resources.workspaceId), eq(projects.id, resources.ownerId)),
    )
    .where(
      within(
        scoped(resources, workspaceId),
        eq(resources.ownerType, 'project'),
        isNotNull(resources.pinnedRank),
        isNull(projects.archivedAt),
        isNull(projects.deletedAt),
      ),
    )
    .orderBy(asc(projects.rank), asc(projects.id), asc(resources.pinnedRank))
  return rows.map((r) => r.resource)
}

/**
 * Forgets the addresses two things hold of each other, once they are no longer connected: the
 * connection stood in their place. A pinned one is a shortcut of its own and stays.
 */
export async function forgetAddresses(
  tx: Tx,
  ctx: Actor,
  a: { type: ObjectType; ids: readonly string[] },
  b: { type: ObjectType; ids: readonly string[] },
): Promise<void> {
  for (const [own, far] of [
    [a, b],
    [b, a],
  ] as const) {
    const held = await resourcesOf(tx, ctx.workspaceId, { type: own.type, id: '' }, [...own.ids])
    const gone = held.filter((r) => {
      const of = r.pinnedRank === null ? thingAddress(r.url) : null
      return of?.type === far.type && far.ids.includes(of.id)
    })
    if (gone.length === 0) continue
    await letGo(
      tx,
      ctx.now,
      gone.flatMap((r) => [r.iconId, r.imageId]),
    )
    await tx.delete(resources).where(
      inArray(
        resources.id,
        gone.map((r) => r.id),
      ),
    )
  }
}

export async function getResource(
  q: Queryable,
  workspaceId: WorkspaceId,
  id: ResourceId,
): Promise<Resource> {
  const [row] = await q
    .select()
    .from(resources)
    .where(within(scoped(resources, workspaceId), eq(resources.id, id)))
  if (!row) throw new NotFound('Resource')
  return row
}

/** The same address however it is written: its host's case, a trailing slash, an empty fragment. */
function sameAddress(a: string, b: string): boolean {
  const norm = (u: string) => URL.parse(u)?.href ?? u
  return norm(a) === norm(b)
}

/** The owner's resource with this address, if it has one. */
export async function resourceAt(
  q: Queryable,
  owner: Owner,
  url: string,
  ids: string[],
  except?: ResourceId,
): Promise<Resource | null> {
  const rows = await q
    .select()
    .from(resources)
    .where(and(eq(resources.ownerType, owner.type), inArray(resources.ownerId, ids)))
  return rows.find((r) => r.id !== except && sameAddress(r.url, url)) ?? null
}

/** Held per owner, in the platform's key series. */
const ADD_LOCK = 7_301_013

/**
 * Appends a resource after the owner's last one. An address the owner already has is not added
 * twice: that resource is answered instead, with `existing` set. Two added to one owner at the same
 * moment go one after the other, since each has to see the other's place and address. Call it
 * before the transaction locks or writes anything else, so that nobody who waits here holds a row.
 */
export async function addResource(
  tx: Tx,
  ctx: Actor,
  input: { owner: Owner; url: string; name?: string | null | undefined },
  ids: string[] = [input.owner.id],
): Promise<Resource & { existing: boolean }> {
  // By the same one of its ids, whichever of them it was named by.
  await lockFor(tx, ADD_LOCK, `${input.owner.type}:${ids.toSorted()[0]}`)
  const had = await resourceAt(tx, input.owner, input.url, ids)
  if (had) return { ...had, existing: true }
  return { ...(await insertResource(tx, ctx, input, ids)), existing: false }
}

async function insertResource(
  tx: Tx,
  ctx: Actor,
  input: { owner: Owner; url: string; name?: string | null | undefined },
  ids: string[],
): Promise<Resource> {
  const [last] = await tx
    .select({ rank: resources.rank })
    .from(resources)
    .where(and(eq(resources.ownerType, input.owner.type), inArray(resources.ownerId, ids)))
    .orderBy(desc(resources.rank), desc(resources.id))
    .limit(1)
  const [row] = await tx
    .insert(resources)
    .values({
      id: newId(resourceId),
      workspaceId: ctx.workspaceId,
      ownerType: input.owner.type,
      ownerId: input.owner.id,
      url: input.url,
      name: input.name ?? null,
      rank: rankBetween(last?.rank ?? null, null),
      createdAt: ctx.now,
    })
    .returning()
  await eventLog(tx, ctx).append(input.owner, 'resource_added', { url: row!.url, name: row!.name })
  return row!
}

/**
 * Gives `to` the resources `from` has, in their order: what a repeating task's next one keeps.
 * Each gets a card of its own, so no picture is shared; nothing is logged, since nobody has done
 * anything to `to` yet.
 */
export async function copyResources(tx: Tx, ctx: Actor, from: Owner, to: Owner): Promise<void> {
  const rows = await tx
    .select()
    .from(resources)
    .where(
      within(
        scoped(resources, ctx.workspaceId),
        eq(resources.ownerType, from.type),
        eq(resources.ownerId, from.id),
      ),
    )
  if (rows.length === 0) return
  await tx.insert(resources).values(
    rows.map((r) => ({
      ...r,
      ...NO_PREVIEW,
      // A link already read in vain stays so; any other is read for itself, pictures and all.
      previewState: r.previewState === 'none' ? ('none' as const) : ('pending' as const),
      id: newId(resourceId),
      ownerType: to.type,
      ownerId: to.id,
    })),
  )
}

export async function updateResource(
  tx: Tx,
  ctx: Actor,
  id: ResourceId,
  patch: UpdateResourceBody,
  idsOf: (owner: Owner) => Promise<string[]> = async (owner) => [owner.id],
): Promise<Resource> {
  const row = await getResource(tx, ctx.workspaceId, id)
  const ids = await idsOf({ type: row.ownerType, id: row.ownerId })
  if (patch.pinnedRank !== undefined && patch.pinnedRank !== null && row.ownerType !== 'project') {
    throw new OnlyProjectsPin()
  }
  if (patch.pinnedRank !== undefined && patch.pinnedRank !== null) {
    const [taken] = await tx
      .select({ id: resources.id })
      .from(resources)
      .where(
        and(
          eq(resources.ownerType, row.ownerType),
          eq(resources.ownerId, row.ownerId),
          eq(resources.pinnedRank, patch.pinnedRank),
        ),
      )
    if (taken && taken.id !== row.id) throw new KeyTaken(patch.pinnedRank)
  }
  const neighbourId = patch.beforeId ?? patch.afterId
  // Another address is another page: its card is fetched anew, and the old one's pictures go.
  const moved = patch.url !== undefined && patch.url !== row.url
  if (
    moved &&
    (await resourceAt(tx, { type: row.ownerType, id: row.ownerId }, patch.url!, ids, id))
  ) {
    throw new AlreadyThere()
  }
  if (moved) await letGo(tx, ctx.now, [row.iconId, row.imageId])
  const set = {
    ...(patch.url !== undefined ? { url: patch.url } : {}),
    ...(moved ? { ...NO_PREVIEW, previewState: 'pending' as const } : {}),
    ...(patch.name !== undefined ? { name: patch.name } : {}),
    ...(patch.pinnedRank !== undefined ? { pinnedRank: patch.pinnedRank } : {}),
    ...(neighbourId !== undefined
      ? { rank: await rankNextTo(tx, row, ids, neighbourId, patch.beforeId !== undefined) }
      : {}),
  }
  if (Object.keys(set).length === 0) return row
  // A drag among a project's pinned ones changes their number keys, in the same step; a number
  // given in the same patch is the person's own and is not overruled.
  const tracking =
    neighbourId !== undefined && patch.pinnedRank === undefined && row.ownerType === 'project'
  const before = tracking ? await pinnedInOrder(tx, row.ownerId) : []
  const [updated] = await tx.update(resources).set(set).where(eq(resources.id, id)).returning()
  if (tracking && (await renumberPinned(tx, row.ownerId, before))) {
    return getResource(tx, ctx.workspaceId, id)
  }
  return updated!
}

/** A project's pinned resources, in the order they stand in. */
async function pinnedInOrder(tx: Tx, projectId: string): Promise<ResourceId[]> {
  const rows = await tx
    .select({ id: resources.id })
    .from(resources)
    .where(
      and(
        eq(resources.ownerType, 'project'),
        eq(resources.ownerId, projectId),
        isNotNull(resources.pinnedRank),
      ),
    )
    .orderBy(asc(resources.rank), asc(resources.id))
  return rows.map((r) => r.id)
}

/**
 * When a move has changed the order the pinned ones stand in (`before` is the order they stood
 * in), gives them the number keys 1, 2, 3 in the new order. Moving an unpinned one, or a pinned
 * one within the unpinned, leaves their keys as they were. Answers whether any key changed.
 */
async function renumberPinned(
  tx: Tx,
  projectId: string,
  before: readonly ResourceId[],
): Promise<boolean> {
  const after = await pinnedInOrder(tx, projectId)
  if (after.every((id, at) => id === before[at])) return false
  // The keys are unique, so they all move aside before any takes its new number.
  await tx
    .update(resources)
    .set({ pinnedRank: null })
    .where(and(eq(resources.ownerType, 'project'), inArray(resources.id, after)))
  for (const [at, id] of after.entries()) {
    await tx
      .update(resources)
      .set({ pinnedRank: at + 1 })
      .where(eq(resources.id, id))
  }
  return true
}

/**
 * The rank that puts `row` just before or just after `neighbourId` among its owner's resources.
 * Only the moved row is written. A neighbour that is not one of the same owner's is refused.
 */
async function rankNextTo(
  tx: Tx,
  row: Resource,
  ids: string[],
  neighbourId: ResourceId,
  before: boolean,
): Promise<string> {
  const siblings = and(
    eq(resources.ownerType, row.ownerType),
    inArray(resources.ownerId, ids),
    ne(resources.id, row.id),
  )
  const [neighbour] = await tx
    .select({ rank: resources.rank })
    .from(resources)
    .where(and(siblings, eq(resources.id, neighbourId)))
  if (!neighbour) throw new NotANeighbour()
  // Strictly before or after: ranks are not unique, and rankBetween needs before < after.
  if (before) {
    const [prev] = await tx
      .select({ rank: resources.rank })
      .from(resources)
      .where(and(siblings, lt(resources.rank, neighbour.rank)))
      .orderBy(desc(resources.rank), desc(resources.id))
      .limit(1)
    return rankBetween(prev?.rank ?? null, neighbour.rank)
  }
  const [next] = await tx
    .select({ rank: resources.rank })
    .from(resources)
    .where(and(siblings, gt(resources.rank, neighbour.rank)))
    .orderBy(asc(resources.rank), asc(resources.id))
    .limit(1)
  return rankBetween(neighbour.rank, next?.rank ?? null)
}

/**
 * Moves the resources of `from`, a row of a thing about to be deleted, to `to`, another of its
 * rows, in their places; an address `to` already has goes with `from`.
 */
export async function moveResources(tx: Tx, ctx: Actor, from: Owner, to: Owner): Promise<void> {
  for (const r of await resourcesOf(tx, ctx.workspaceId, from)) {
    if (await resourceAt(tx, to, r.url, [to.id])) continue
    await tx
      .update(resources)
      .set({ ownerType: to.type, ownerId: to.id })
      .where(eq(resources.id, r.id))
  }
}

/** What a resource's card was, cleared. */
const NO_PREVIEW = { previewTitle: null, previewSite: null, iconId: null, imageId: null }

/**
 * Marks a resource's card to be fetched again; its pictures stay until the new ones arrive. With
 * fetching off there is nothing to fetch it with, and it stays as it is.
 */
export async function refreshPreview(
  tx: Tx,
  ctx: Actor,
  id: ResourceId,
  opts: { previews: boolean },
): Promise<Resource> {
  const current = await getResource(tx, ctx.workspaceId, id)
  if (!opts.previews) return current
  const [row] = await tx
    .update(resources)
    .set({ previewState: 'pending' })
    .where(eq(resources.id, id))
    .returning()
  return row!
}
