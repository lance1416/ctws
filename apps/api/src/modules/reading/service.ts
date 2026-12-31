import {
  type CreateReadingItemBody,
  type UpdateReadingItemBody,
  type WorkspaceId,
  type ReadingId,
  readingId,
  type DeletedResponse,
} from '@ctws/contracts'
import { lockDeletions } from '../../platform/db/locks'
import { newId } from '../../platform/db/ids'
import { eq, sql } from 'drizzle-orm'
import type { Db, Queryable } from '../../platform/db/client'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { eventLog } from '../../shell/events'
import { madeBefore } from '../../shell/made'
import { bury, namesOfDeleted } from '../../shell/tombstones'
import type { LinkRegistry } from '../../shell/links'
import { assertProjectsVisible, inProject } from '../../shell/projects'
import { WrongKindError } from './errors'
import { getReadingItem, lockReadingItem, type ReadingItemRow } from './queries'

const subject = (id: ReadingId) => ({ type: 'reading' as const, id })
import { readingItems } from './tables'
import type { Unfurl } from './unfurl/unfurl'
import { NotFound } from '../../platform/errors'

/** How the reading module reaches the outside world. */
export type ReadingDeps = { unfurl: Unfurl; enabled: boolean }

export async function createReadingItem(
  db: Db,
  { workspaceId, now }: Actor,
  body: CreateReadingItemBody,
): Promise<ReadingItemRow> {
  const values =
    body.kind === 'link'
      ? { kind: 'link' as const, url: body.url, title: null }
      : { kind: 'book' as const, url: null, title: body.title }
  return db.transaction(async (tx) => {
    const id = body.id ?? newId(readingId)
    const named = { type: 'reading', id: body.id, entity: 'Reading item' } as const
    if (await madeBefore(tx, { workspaceId, now }, readingItems, named)) {
      return getReadingItem(tx, workspaceId, id)
    }
    const [created] = await tx
      .insert(readingItems)
      // The list itself is the inbox, so everything starts as to read.
      .values({
        id,
        workspaceId,
        status: 'todo',
        ...values,
        createdAt: now,
        updatedAt: now,
      })
      .returning({ id: readingItems.id })
    await eventLog(tx, { workspaceId, now }).append(subject(created!.id), 'created', { to: values })
    return getReadingItem(tx, workspaceId, created!.id)
  })
}

export async function updateReadingItem(
  registry: LinkRegistry,
  db: Queryable,
  { workspaceId, now }: Actor,
  id: ReadingId,
  patch: UpdateReadingItemBody,
): Promise<ReadingItemRow> {
  return db.transaction(async (tx) => {
    const current = await lockReadingItem(tx, workspaceId, id)
    // The other kind's fields: the table's check would refuse them too, but as a bare 500.
    if (patch.url !== undefined && current.kind !== 'link') throw new WrongKindError('url', 'book')
    if (patch.author !== undefined && current.kind !== 'book') {
      throw new WrongKindError('author', 'link')
    }
    // An untitled link shows its host; an untitled book is not a book.
    if (patch.title === null && current.kind === 'book') {
      throw new WrongKindError('empty title', 'book')
    }
    if (patch.projectId) await assertProjectsVisible(tx, workspaceId, [patch.projectId])
    // Who is named, then and now: the timeline says them, and reading does not know people.
    const named = new Map<string, string>()
    const asked = [patch.recommendedById, current.recommendedBy].filter((x) => !!x) as string[]
    if (patch.recommendedById !== undefined && asked.length > 0) {
      const who = await registry.of('person').rows(tx, workspaceId, { ids: asked, limit: 2 })
      for (const p of who) named.set(p.id, p.title)
      // Taken back, a change can name one deleted since.
      for (const [id, name] of await namesOfDeleted(tx, workspaceId, 'person', asked)) {
        named.set(id, name)
      }
      if (patch.recommendedById && !named.has(patch.recommendedById)) throw new NotFound('Person')
    }

    const { recommendedById, ...fields } = patch
    const log = eventLog(tx, { workspaceId, now })
    for (const field of ['title', 'url', 'author', 'status', 'projectId', 'planOn'] as const) {
      const next = fields[field]
      if (next !== undefined && next !== current[field]) {
        await log.append(subject(id), 'field_changed', { field, from: current[field], to: next })
      }
    }
    if (recommendedById !== undefined && recommendedById !== current.recommendedBy) {
      await log.append(subject(id), 'field_changed', {
        field: 'recommendedBy',
        from: current.recommendedBy,
        to: recommendedById,
        fromName: current.recommendedBy ? (named.get(current.recommendedBy) ?? null) : null,
        toName: recommendedById ? (named.get(recommendedById) ?? null) : null,
      })
    }
    await tx
      .update(readingItems)
      .set({
        ...fields,
        ...(recommendedById !== undefined ? { recommendedBy: recommendedById } : {}),
        updatedAt: now,
      })
      .where(within(scoped(readingItems, workspaceId), eq(readingItems.id, id)))
    return getReadingItem(tx, workspaceId, id)
  })
}

/** Deletes an item for good: a tombstone, and the row goes. */
export async function deleteReadingItem(
  db: Db,
  ctx: Actor,
  id: ReadingId,
): Promise<DeletedResponse['undo']> {
  return db.transaction(async (tx) => {
    await lockDeletions(tx, ctx.workspaceId)
    const { projectId, projectName, ...current } = await lockReadingItem(tx, ctx.workspaceId, id)
    const title = current.title ?? current.fetchedTitle ?? current.url ?? ''
    const grave = { type: 'reading' as const, id, title, place: { projectId, projectName } }
    const undo = await bury(tx, ctx, [grave], {
      type: 'reading',
      id,
      title,
      facts: { in: (await inProject(tx, ctx.workspaceId, projectId)).in },
      rows: [{ table: 'reading_items', where: sql`t.id = ${id}` }],
    })
    await tx.delete(readingItems).where(eq(readingItems.id, id))
    return undo
  })
}

/**
 * Fetches a new link's own title after the item is committed, so a slow or silent site never loses
 * the capture.
 */
export async function withFetched(
  deps: ReadingDeps,
  db: Db,
  workspaceId: WorkspaceId,
  row: ReadingItemRow,
): Promise<ReadingItemRow> {
  if (!deps.enabled || row.kind !== 'link' || row.fetchedTitle !== null) return row
  // The table's shape check gives every link a url.
  const facts = await deps.unfurl(row.url!).catch(() => null)
  if (!facts) return row
  await db
    .update(readingItems)
    .set({ fetchedTitle: facts.title, fetchedSummary: facts.summary })
    .where(within(scoped(readingItems, workspaceId), eq(readingItems.id, row.id)))
  return getReadingItem(db, workspaceId, row.id)
}
