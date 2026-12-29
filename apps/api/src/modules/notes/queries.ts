import {
  NOTE_ANCHOR_TYPES,
  type NoteFolderId,
  type NoteId,
  type ObjectType,
  type WorkspaceId,
} from '@ctws/contracts'
import { and, asc, desc, eq, inArray, isNotNull, or, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { NotFound } from '../../platform/errors'
import {
  keyedPageOf,
  keyedSpan,
  type Page,
  type PageAsked,
  pageOf,
  spanOf,
} from '../../platform/db/page'
import { rowsOf } from '../../platform/db/raw'
import { LIKE_ESCAPE, likePattern, writtenMatches } from '../../platform/db/sql'
import { scoped, within } from '../../platform/db/scope'
import { afterCursor, type TimelineSpan } from '../../shell/events'
import { listFolders } from './folders'
import { dayNamed } from './linkable'
import { type Note, type NoteFolder, notes } from './tables'

export async function getNote(q: Queryable, workspaceId: WorkspaceId, id: NoteId): Promise<Note> {
  const [row] = await q
    .select()
    .from(notes)
    .where(within(scoped(notes, workspaceId), eq(notes.id, id)))
  if (!row) throw new NotFound('Note')
  return row
}

/** What the list is narrowed to, and the order asked for. */
export type NoteFilter = {
  anchor?: { type: ObjectType; id: string } | undefined
  q?: string | undefined
  folderId?: NoteFolderId | undefined
  pinned?: boolean
  onThing?: boolean
  sort?: 'edited' | 'title' | undefined
}

/** A folder and every folder in it, however deep. */
function withInner(folders: readonly NoteFolder[], id: NoteFolderId): NoteFolderId[] {
  const inner = folders.filter((f) => f.parentId === id)
  return [id, ...inner.flatMap((f) => withInner(folders, f.id))]
}

/** What a note is filed under by title: its title, else the first line of what it says. */
const titled = sql`lower(coalesce(nullif(${notes.title}, ''), ltrim(split_part(${notes.body}, E'\\n', 1), '#*- ')))`

const counted = z.object({
  all: z.number(),
  pinned: z.number(),
  onThing: z.number(),
})

/** The filters' own numbers: of every note, whatever is asked. A folder's counts those in it. */
async function noteCounts(q: Queryable, workspaceId: WorkspaceId) {
  const [whole, inFolder, folders] = await Promise.all([
    q.execute(sql`
      select count(*)::int as "all",
        count(*) filter (where pinned_at is not null)::int as pinned,
        count(*) filter (where anchor_type is not null)::int as "onThing"
      from notes where ${scoped(notes, workspaceId)}`),
    q.execute(sql`
      select folder_id::text as id, count(*)::int as count from notes
      where ${scoped(notes, workspaceId)} and folder_id is not null group by folder_id`),
    listFolders(q, workspaceId),
  ])
  const direct = new Map(
    rowsOf(inFolder, z.object({ id: z.string(), count: z.number() })).map((r) => [r.id, r.count]),
  )
  const { all, pinned, onThing } = rowsOf(whole, counted)[0]!
  return {
    all,
    folders,
    counts: {
      pinned,
      onThing,
      folders: folders.map((f) => ({
        id: f.id,
        count: withInner(folders, f.id).reduce((n, id) => n + (direct.get(id) ?? 0), 0),
      })),
    },
  }
}

/**
 * What a note says, and what it is called where that is not its title: a day's by its date, an
 * untitled one of a meeting by the meeting and its day.
 */
const matching = (text: string, workspaceId: WorkspaceId) =>
  or(
    writtenMatches(['notes.title', 'notes.body'], text),
    dayNamed(text),
    sql`(${notes.title} is null and ${notes.anchorType} = 'meeting' and exists (
      select 1 from meetings m
      where m.id = ${notes.anchorId} and m.workspace_id = ${workspaceId} and m.deleted_at is null
        and concat_ws(', ', m.title, to_char(left(${notes.occurrenceId}, 10)::date, 'Mon FMDD, YYYY'))
          ilike ${likePattern(text)} escape ${LIKE_ESCAPE}))`,
  )

/** Newest edited first, or by title; every note, or those the filters leave. */
export async function listNotes(
  q: Queryable,
  workspaceId: WorkspaceId,
  filter: NoteFilter,
  asked: PageAsked,
  timezone: string,
): Promise<
  Page<Note> & {
    total: number
    all: number
    counts: Awaited<ReturnType<typeof noteCounts>>['counts']
    months: { month: string; count: number }[]
  }
> {
  const { all, folders, counts } = await noteCounts(q, workspaceId)
  const { anchor, folderId } = filter
  const where = within(
    scoped(notes, workspaceId),
    anchor
      ? and(
          eq(notes.anchorType, anchor.type as (typeof NOTE_ANCHOR_TYPES)[number]),
          eq(notes.anchorId, anchor.id),
        )
      : undefined,
    filter.q ? matching(filter.q, workspaceId) : undefined,
    folderId ? inArray(notes.folderId, withInner(folders, folderId)) : undefined,
    filter.pinned ? isNotNull(notes.pinnedAt) : undefined,
    filter.onThing ? isNotNull(notes.anchorType) : undefined,
  )
  const months = rowsOf(
    await q.execute(sql`
      select to_char(notes.updated_at at time zone ${timezone}, 'YYYY-MM') as month,
        count(*)::int as count
      from notes where ${where} group by 1 order by 1 desc`),
    z.object({ month: z.string(), count: z.number() }),
  )
  const total = months.reduce((n, m) => n + m.count, 0)
  if (filter.sort === 'title') {
    const span = spanOf(asked)
    const rows = await q
      .select()
      .from(notes)
      .where(where)
      .orderBy(sql`${titled} asc`, asc(notes.id))
      .limit(span.limit)
      .offset(span.offset)
    return { ...pageOf(rows, asked), total, all, counts, months: [] }
  }
  const span = keyedSpan(asked, { at: notes.updatedAt, id: notes.id })
  const rows = await q
    .select()
    .from(notes)
    .where(and(where, span.after))
    .orderBy(desc(notes.updatedAt), desc(notes.id))
    .limit(span.limit)
  const page = keyedPageOf(rows, asked, (r) => ({ at: r.updatedAt, id: r.id }))
  return { ...page, total, all, counts, months }
}

/** The instant a note sits at on a timeline: the day it was about, else when it was written. */
const noteAt = sql`coalesce(${notes.heldAt}, ${notes.createdAt})`

/**
 * The notes hung on one thing, newest first, for its timeline; nothing for a kind notes skip. A
 * project's timeline also carries the notes of the meetings held under it, read here by
 * the meeting's `project_id` since no module owns both.
 */
export async function notesOn(
  q: Queryable,
  workspaceId: WorkspaceId,
  anchor: { type: ObjectType; id: string },
  span: TimelineSpan,
): Promise<Note[]> {
  if (!(NOTE_ANCHOR_TYPES as readonly string[]).includes(anchor.type)) return []
  const hungHere = sql`(${notes.anchorType} = ${anchor.type} and ${notes.anchorId} = ${anchor.id})`
  const onItsMeetings =
    anchor.type === 'project'
      ? sql`(${notes.anchorType} = 'meeting' and ${notes.anchorId} in (
          select m.id from meetings m
          where m.project_id = ${anchor.id} and m.workspace_id = ${workspaceId} and m.deleted_at is null))`
      : undefined
  return q
    .select()
    .from(notes)
    .where(
      within(
        scoped(notes, workspaceId),
        onItsMeetings ? or(hungHere, onItsMeetings) : hungHere,
        afterCursor(span, 'note', { at: noteAt, id: notes.id }),
      ),
    )
    .orderBy(desc(noteAt), desc(notes.id))
    .limit(span.limit)
}

/**
 * Words in a body: runs of non-space that hold a letter or a digit, so Markdown's own marks
 * (`#`, `-`, `*`) are not words; a CJK character counts as a word of its own.
 */
export function wordCount(body: string): number {
  const cjk = (body.match(/[㐀-䶿一-鿿]/g) ?? []).length
  const latin = body
    .replace(/[㐀-䶿一-鿿]/g, ' ')
    .split(/\s+/)
    .filter((w) => /[\p{L}\p{N}]/u.test(w)).length
  return cjk + latin
}
