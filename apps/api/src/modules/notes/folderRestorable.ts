import { depthOf, FOLDER_DEPTH, freeName, mayGoInto, restoredName } from '@ctws/core'
import type { Tx } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'
import { type Restorable, type Restoring, takeOwnChanges, type Told } from '../../shell/deletions'
import { listFolders, lockFolders } from './folders'

/** How long a folder's name may be. */
const LONGEST = 200

type Placed = { id: string; parentId: string | null; name: string }

/**
 * Where a folder goes back to, by which name, and what goes back into it: what moved up when it
 * was deleted and is there still. A name taken since is not taken back from the one that has it.
 */
async function place(tx: Tx, ctx: Actor, { id, kept }: Restoring): Promise<Told> {
  const row = takeOwnChanges(kept, 'note_folders', id)
  const { schema } = kept.rows.find((g) => g.table === 'note_folders')!
  const all: Placed[] = await listFolders(tx, ctx.workspaceId)
  const byId = new Map(all.map((f) => [f.id, f]))
  const wasIn = row.parent_id as string | null
  // One that is gone stays in the row: the pointer to it is emptied and waits for it, as any does.
  const isGone = wasIn !== null && !byId.has(wasIn)
  let parentId = isGone ? null : wasIn
  while (parentId !== null && depthOf(all, parentId) >= FOLDER_DEPTH) {
    parentId = byId.get(parentId)!.parentId
  }
  if (!isGone) row.parent_id = parentId
  const own = String(row.name)
  all.push({ id, parentId, name: own })

  const inside = new Set<string>()
  let leftElsewhere = 0
  kept.changed = kept.changed.filter((change) => {
    const child = change.table === 'note_folders' ? byId.get(change.id) : undefined
    const movedTo = (change.now.parent_id ?? null) as string | null
    // One deleted since waits for its own restore; one moved since is seen to have been.
    if (!child || child.parentId !== movedTo) return true
    if (!mayGoInto(all, child.id, id)) {
      leftElsewhere += 1
      return false
    }
    // Its name of before, unless it was renamed since.
    const isAsLeft = change.was.name !== undefined && child.name === change.now.name
    const name = freeName(isAsLeft ? String(change.was.name) : child.name, inside)
    inside.add(name)
    child.parentId = id
    change.was = { parent_id: id, name }
    change.now = { parent_id: movedTo }
    return true
  })

  const beside = all.filter((f) => f.parentId === parentId && f.id !== id).map((f) => f.name)
  const name = restoredName(own, new Set(beside), LONGEST)
  // What goes back into it can have its name until then, so it takes that after them.
  row.name = id
  const naming = { was: { name }, now: { name: id }, edited: false }
  kept.changed.push({ schema, table: 'note_folders', id, ...naming })
  return {
    leftElsewhere,
    ...(isGone && { elsewhere: { why: 'gone', lost: 'folder' } }),
    ...(name !== own && { renamedFrom: own }),
  }
}

export const folderRestorable: Restorable = {
  type: 'folder',
  lock: lockFolders,
  place,
  settle: async (_tx, _ctx, { stayed, told }) => ({
    leftElsewhere: (told.leftElsewhere ?? 0) + stayed.length,
  }),
  present: async (q, { workspaceId }, id) => {
    const all = await listFolders(q, workspaceId)
    const folder = all.find((f) => f.id === id)
    if (!folder) return null
    const parent = all.find((f) => f.id === folder.parentId)
    return {
      title: folder.name,
      in: parent ? { type: 'folder', id: parent.id, title: parent.name } : null,
      archived: false,
    }
  },
}
