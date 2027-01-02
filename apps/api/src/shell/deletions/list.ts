import {
  DELETED_KINDS,
  type Deletion,
  type DeletionsQuery,
  type DeletionsResponse,
  type ObjectType,
  type TombstoneResponse,
  type UserId,
  userId,
  type Who,
} from '@ctws/contracts'
import { daysBetween, dayIn } from '@ctws/core'
import { and, desc, eq, getTableColumns, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { keyedPageOf, keyedSpan, type PageAsked } from '../../platform/db/page'
import { rowsOf } from '../../platform/db/raw'
import { type Moment, type Reader, scoped, within } from '../../platform/db/scope'
import { textMatches } from '../../platform/db/sql'
import { whoAre } from '../members/who'
import { canComeBack, ofWorkspace } from './keep'
import { deletions, type EntryRow, NO_FACTS } from './tables'

const { kept: _, ...ENTRY } = getTableColumns(deletions)

function toDeletion(
  row: EntryRow,
  { now, zone }: Reader & Moment,
  by: ReadonlyMap<UserId, Who>,
): Deletion {
  return {
    id: row.id,
    type: row.objectType,
    objectId: row.objectId,
    title: row.title,
    ...NO_FACTS,
    ...row.facts,
    by: (row.byId && by.get(row.byId)) || null,
    deletedAt: row.wentAt.toISOString(),
    until: row.until.toISOString(),
    daysLeft: Math.max(0, daysBetween(dayIn(now, zone), dayIn(row.until, zone))),
  }
}

/** Who deleted what can still be brought back, and how much each, by name. */
async function whoDeleted(
  q: Queryable,
  { workspaceId, now }: Moment,
): Promise<DeletionsResponse['people']> {
  const counted = rowsOf(
    await q.execute(sql`
      select d.by_id as id, count(*)::int as count from deletions d
      where ${ofWorkspace(workspaceId)} and ${canComeBack(now)} and d.by_id is not null
      group by d.by_id`),
    z.object({ id: userId, count: z.number() }),
  )
  const who = await whoAre(
    q,
    counted.map((one) => one.id),
  )
  return counted
    .flatMap(({ id, count }) => {
      const one = who.get(id)
      return one ? [{ ...one, count }] : []
    })
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

/** What can still be brought back, the newest first; never reads a copy. */
export async function listDeletions(
  q: Queryable,
  who: Reader & Moment,
  asked: PageAsked & Pick<DeletionsQuery, 'q' | 'type' | 'by'>,
): Promise<DeletionsResponse> {
  // In one statement, so that the numbers and the newest are of the same moment.
  const kinds = rowsOf(
    await q.execute(sql`
      select d.object_type as type, count(*)::int as count, max(d.deleted_at) as newest
      from deletions d
      where ${ofWorkspace(who.workspaceId)} and ${canComeBack(who.now)}
      group by d.object_type`),
    z.object({ type: z.enum(DELETED_KINDS), count: z.number(), newest: z.coerce.date() }),
  )
  const all = kinds.reduce((n, k) => n + k.count, 0)
  const newest = kinds.reduce<Date | null>(
    (at, k) => (at === null || k.newest > at ? k.newest : at),
    null,
  )

  const { limit, after } = keyedSpan(asked, { at: deletions.wentAt, id: deletions.id })
  const meets = and(
    sql`${deletions.kept} is not null and ${deletions.restoredAt} is null`,
    sql`${deletions.until} >= ${who.now}`,
    asked.q ? textMatches(['deletions.title'], asked.q) : undefined,
    asked.type ? eq(deletions.objectType, asked.type) : undefined,
    asked.by ? eq(deletions.byId, asked.by) : undefined,
  )
  const rows = await q
    .select(ENTRY)
    .from(deletions)
    .where(within(scoped(deletions, who.workspaceId), meets, after))
    .orderBy(desc(deletions.wentAt), desc(deletions.id))
    .limit(limit)
  const [total] = await q
    .select({ n: sql<number>`count(*)::int` })
    .from(deletions)
    .where(within(scoped(deletions, who.workspaceId), meets))
  const people = who.isTeam ? await whoDeleted(q, who) : []
  const by = new Map(people.map(({ count: _, ...person }) => [person.id, person]))
  const page = keyedPageOf(rows, asked, (r) => ({ at: r.wentAt, id: r.id }))
  return {
    deletions: page.rows.map((r) => toDeletion(r, who, by)),
    total: total!.n,
    all,
    newest: newest?.toISOString() ?? null,
    kinds: DELETED_KINDS.flatMap((type) => {
      const k = kinds.find((k) => k.type === type)
      return k ? [{ type, count: k.count }] : []
    }),
    people,
    page: page.page,
  }
}

/** What brings a deleted thing back, for its old address; null when nothing does. */
export async function wayBack(
  q: Queryable,
  { workspaceId, now }: Moment,
  subject: { type: ObjectType; id: string },
): Promise<TombstoneResponse['restore']> {
  const [row] = await q
    .select(ENTRY)
    .from(deletions)
    .where(
      within(
        scoped(deletions, workspaceId),
        sql`${deletions.kept} is not null and ${deletions.restoredAt} is null`,
        sql`${deletions.until} >= ${now}`,
        sql`${deletions.id} = (
          select deletion_id from tombstones
          where object_type = ${subject.type} and object_id = ${subject.id})`,
      ),
    )
  if (!row) return null
  const isItself = row.objectType === subject.type && row.objectId === subject.id
  return {
    deletionId: row.id,
    until: row.until.toISOString(),
    // Only a thing takes others with it: a folder and a web link go alone.
    with: isItself
      ? null
      : { type: row.objectType as ObjectType, id: row.objectId, title: row.title },
  }
}
