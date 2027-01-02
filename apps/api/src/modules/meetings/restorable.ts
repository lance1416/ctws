import { type MeetingId, meetingId, userId } from '@ctws/contracts'
import { eq, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Tx } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { type Actor, scoped, within } from '../../platform/db/scope'
import { sqlValues } from '../../platform/db/sql'
import {
  type Change,
  inACopy,
  OwnerDeletedError,
  OwnerGoneError,
  type Restorable,
  type Restoring,
  rowsIn,
  type SavedRow,
  SeriesChangedError,
  type Told,
} from '../../shell/deletions'
import { stillIn } from '../../shell/members'
import { inProject, projectGone } from '../../shell/projects'
import { recomputeBounds } from './bounds'
import { meetings } from './tables'

type Kept = Restoring['kept']

/** How a deleted meeting comes back: held once, a whole series, or the end of one. */
export const meetingRestorable: Restorable = {
  type: 'meeting',
  links: {
    meeting_attendees: (row) => [
      { type: 'meeting', id: String(row.meeting_id) },
      { type: 'person', id: String(row.person_id) },
    ],
  },
  place,
  settle,
  present: async (q, { workspaceId }, id) => {
    const [row] = await q
      .select({ title: meetings.title, projectId: meetings.projectId })
      .from(meetings)
      .where(within(scoped(meetings, workspaceId), eq(meetings.id, meetingId.parse(id))))
    if (!row) return null
    return { title: row.title, ...(await inProject(q, workspaceId, row.projectId)) }
  },
}

const partsIn = (kept: Kept) => rowsIn(kept.rows, 'meetings').map((m) => String(m.id))

/** The rule the delete gave a series that stayed, where this was its end. */
const endOf = (kept: Kept, id: string) =>
  kept.changed.find((c) => c.table === 'meetings' && c.id === id && 'rrule' in c.now)

async function place(tx: Tx, ctx: Actor, { id, kept }: Restoring): Promise<Told> {
  const end = endOf(kept, id)
  if (end) await placeEnd(tx, ctx, kept, id, String(end.now.rrule))
  await nameTheDeleted(tx, ctx, kept)
  // Nobody leaves between the look at who is still here and the rows that name them.
  const members = rowsIn(kept.rows, 'meeting_members').map((m) => userId.parse(m.user_id))
  await stillIn(tx, ctx.workspaceId, members)
  for (const row of rowsIn(kept.rows, 'meetings')) {
    const project = await projectGone(tx, ctx.workspaceId, row.project_id)
    if (project.elsewhere) return project
  }
  return {}
}

/**
 * The end of a series goes back only onto the series. Where its rule was changed since, the dates
 * of the old rule are not put into the new one.
 */
async function placeEnd(tx: Tx, ctx: Actor, kept: Kept, id: string, written: string) {
  const [series] = rowsOf(
    await tx.execute(sql`
      select rrule, title from meetings where id = ${id} and workspace_id = ${ctx.workspaceId}
      for update`),
    z.object({ rrule: z.string().nullable(), title: z.string() }),
  )
  if (!series) {
    const [gone] = rowsOf(
      await tx.execute(sql`
        select title from tombstones
        where object_type = 'meeting' and object_id = ${id} and workspace_id = ${ctx.workspaceId}`),
      z.object({ title: z.string() }),
    )
    if (await inACopy(tx, ctx, { table: 'meetings', id })) {
      throw new OwnerDeletedError(`Restore ${gone!.title} first.`)
    }
    throw new OwnerGoneError('The series is gone.')
  }
  if (series.rrule === written) return
  for (const group of kept.rows) {
    if (group.table === 'meeting_exceptions') {
      group.rows = group.rows.filter((r) => r.meeting_id !== id)
    }
  }
}

/** Adds rows of a table to those of the copy, under the schema of its meetings. */
function addRows(kept: Kept, table: string, rows: SavedRow[]) {
  if (rows.length === 0) return
  const { schema } = kept.rows.find(
    (g) => g.table === 'meetings' || g.table === 'meeting_exceptions',
  )!
  kept.rows.push({ schema, table, rows })
}

/**
 * Who was deleted since is named on the dates held before that, as their delete would have left
 * it; who is back since this delete attends again.
 */
async function nameTheDeleted(tx: Tx, ctx: Actor, kept: Kept) {
  const attendees = rowsIn(kept.rows, 'meeting_attendees')
  const named = rowsIn(kept.rows, 'meeting_deleted_attendees')
  const ids = [...new Set([...attendees, ...named].map((r) => String(r.person_id)))]
  if (ids.length === 0) return
  const there = new Set(
    rowsOf(
      await tx.execute(sql`
        select id::text as id from people
        where workspace_id = ${ctx.workspaceId} and id in (${sqlValues(ids)})`),
      z.object({ id: z.string() }),
    ).map((p) => p.id),
  )
  const gone = new Map(
    rowsOf(
      await tx.execute(sql`
        select object_id::text as id, deleted_at as at from tombstones
        where workspace_id = ${ctx.workspaceId} and object_type = 'person'
          and object_id in (${sqlValues(ids)})`),
      z.object({ id: z.string(), at: z.coerce.date() }),
    ).map((t) => [t.id, t.at]),
  )
  const startOf = new Map(
    rowsIn(kept.rows, 'meetings').map((m) => [String(m.id), new Date(String(m.first_starts_at))]),
  )
  const held = attendees.filter((a) => {
    const at = gone.get(String(a.person_id))
    const start = startOf.get(String(a.meeting_id))
    if (there.has(String(a.person_id))) return false
    return at !== undefined && start !== undefined && start <= at
  })
  const back = named.filter((n) => there.has(String(n.person_id)))
  for (const group of kept.rows) {
    if (group.table !== 'meeting_deleted_attendees') continue
    group.rows = group.rows.filter((r) => !there.has(String(r.person_id)))
  }
  addRows(kept, 'meeting_deleted_attendees', held)
  addRows(kept, 'meeting_attendees', back)
}

/** The spans are worked out again from what is there now. */
async function settle(
  tx: Tx,
  _: Actor,
  { id, kept, stayed }: Restoring & { stayed: readonly Change[] },
): Promise<Told> {
  const end = endOf(kept, id)
  const parts = partsIn(kept)
  for (const part of new Set(end ? [id, ...parts] : parts)) {
    await recomputeBounds(tx, part as MeetingId)
  }
  if (!end || !stayed.some((c) => c.table === 'meetings' && c.id === id)) return {}
  // Its rule was changed since: with no later part there is nothing that can come back.
  if (parts.length === 0) throw new SeriesChangedError()
  return { seriesStays: true }
}
