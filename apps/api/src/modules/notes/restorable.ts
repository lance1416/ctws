import type { ObjectType } from '@ctws/contracts'
import { dayNoteTitle } from '@ctws/core'
import type { Tx } from '../../platform/db/client'
import { lockFor } from '../../platform/db/locks'
import type { Actor } from '../../platform/db/scope'
import { todayIn } from '../../shell/auth'
import {
  handChanges,
  keyOf,
  type Restorable,
  type Restoring,
  type SavedRow,
  tableOf,
  takeOwnChanges,
  type Told,
  whichAreThere,
} from '../../shell/deletions'
import type { LinkRegistry } from '../../shell/links'
import { listFolders } from './folders'
import { monthDay } from './linkable'
import { nameOf, notePresent } from './present'
import { DAY_NOTE_LOCK, dayNote, MEETING_NOTE_LOCK, occurrenceNote } from './service'

const OFF = { anchor_type: null, anchor_id: null, occurrence_id: null }

/** Where a note goes back to: its folder, its thing, or its day, where that has no other note. */
async function place(
  registry: LinkRegistry,
  tx: Tx,
  ctx: Actor,
  { id, kept }: Restoring,
): Promise<Told> {
  const { workspaceId } = ctx
  const row = takeOwnChanges(kept, 'notes', id)
  const { schema } = kept.rows.find((g) => g.table === 'notes')!
  /** Takes it off what is gone. It is put there again when that is back, if it is still `now`. */
  const wait = async (
    at: { type: ObjectType | 'folder'; table: string; id: string },
    lost: SavedRow,
    now: SavedRow,
  ): Promise<Told> => {
    const was = Object.fromEntries(Object.keys(lost).map((c) => [c, row[c] ?? null]))
    Object.assign(row, lost)
    const change = { schema, table: 'notes', id, was, now, edited: false }
    await handChanges(tx, ctx, [{ for: { table: at.table, id: at.id }, change }])
    return { elsewhere: { why: 'gone', lost: at.type } }
  }

  if (row.day) {
    const day = String(row.day)
    await lockFor(tx, DAY_NOTE_LOCK, `${workspaceId}/${day}`)
    if (!(await dayNote(tx, workspaceId, day))) return {}
    row.title = dayNoteTitle(day, await todayIn(tx, workspaceId, ctx.now))
    row.day = null
    return { elsewhere: { why: 'new_note', lost: null } }
  }
  if (row.folder_id) {
    const folder = { type: 'folder' as const, table: 'note_folders', id: String(row.folder_id) }
    const all = await listFolders(tx, workspaceId)
    if (all.some((f) => f.id === folder.id)) return {}
    return wait(folder, { folder_id: null }, { folder_id: null, anchor_type: null })
  }
  if (!row.anchor_type) return {}

  const on = { type: row.anchor_type as ObjectType, id: String(row.anchor_id) }
  if (!(await whichAreThere(tx, workspaceId, [on])).has(keyOf(on))) {
    return wait({ ...on, table: tableOf(on.type) }, OFF, {
      ...OFF,
      folder_id: null,
      pinned_at: null,
    })
  }
  if (!row.occurrence_id) return {}
  const date = String(row.occurrence_id)
  await lockFor(tx, MEETING_NOTE_LOCK, `${workspaceId}/${on.id}/${date}`)
  if (!(await occurrenceNote(tx, workspaceId, on.id, date))) return {}
  // Untitled, it was called by its meeting and the date.
  row.title ??= `${await nameOf(registry, tx, workspaceId, 'meeting', on.id)}, ${monthDay(date.slice(0, 10))}`
  Object.assign(row, OFF)
  return { elsewhere: { why: 'new_note', lost: 'meeting' } }
}

export const noteRestorable = (registry: LinkRegistry): Restorable => ({
  type: 'note',
  place: (tx, ctx, what) => place(registry, tx, ctx, what),
  present: (q, workspaceId, id) => notePresent(registry, q, workspaceId, id),
})
