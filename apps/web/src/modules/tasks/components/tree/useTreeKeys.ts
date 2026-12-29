import { type TaskStatus, type TaskId } from '@ctws/contracts'
import type { StatusMove } from '../../logic/status'
import type { KeyboardEvent } from 'react'
import { useKeyTable } from '../../../../platform/keyboard/keyTable'
import { statusActions, TREE_KEYS } from '../../logic/keys'
import { moveOf, remindOf, statusToDo } from '../../logic/toDo'
import { NewIcon } from '../../../../platform/ui/icons'
import { useActions } from '../../../../shell/actions'
import { blockLength, type FlatRow } from '../../logic/tree/flatten'

/**
 * What the tree's keys do to a row, by the table in `TREE_KEYS`. They read the rows as they are
 * when the key is pressed: a second move pressed before the first one has rendered starts from
 * where the first put the row, not from where the screen still shows it.
 */
export function useTreeKeys({
  rows: rowsNow,
  statusOf,
  setStatus,
  open,
  addChild,
  addSibling,
  move,
  toggle,
  focusRow,
  moveTo,
  remind,
  selected,
}: {
  rows: () => readonly FlatRow[]
  statusOf: (id: TaskId) => TaskStatus
  setStatus: (row: FlatRow, status: StatusMove) => void
  open: (id: TaskId) => void
  addChild: (row: FlatRow) => void
  addSibling: (row: FlatRow) => void
  /** Drops `id` at `slot` (an index into `rows`) at `depth`, as a drag would. */
  move: (rows: readonly FlatRow[], id: TaskId, slot: number, depth: number) => void
  toggle: (id: TaskId) => void
  /** Focuses this row, if there is one. */
  focusRow: (row: FlatRow | undefined) => void
  /** Opens Move to… for this row; only the inbox's rows have it. */
  moveTo?: ((id: TaskId) => void) | undefined
  /** Opens Remind me for this row. */
  remind: (id: TaskId) => void
  /**
   * The row with the focus, for search: its name, its Move to…, and whether a new row can go
   * beside and under it.
   */
  selected: () => { id: TaskId; title: string; moveTo: () => void; grows: boolean } | null
}) {
  const keys = useKeyTable(TREE_KEYS)
  useActions(() => {
    const it = selected()
    const row = it && rowsNow().find((r) => r.id === it.id)
    if (!it || !row) return null
    return {
      at: 'selected',
      title: it.title,
      actions: [
        // A parent's status is its children's.
        ...(row.hasChildren ? [] : statusToDo(statusOf(row.id), (next) => setStatus(row, next))),
        remindOf(() => remind(row.id)),
        moveOf(it.moveTo, moveTo ? 'M' : undefined),
        ...(it.grows
          ? [
              {
                id: 'task.addChild',
                label: 'Add a subtask',
                icon: NewIcon,
                keys: 'Alt+Enter',
                run: () => addChild(row),
              },
              {
                id: 'task.addSibling',
                label: 'Add a task below',
                icon: NewIcon,
                keys: 'Shift+Enter',
                run: () => addSibling(row),
              },
            ]
          : []),
      ],
    }
  })

  return (e: KeyboardEvent<HTMLButtonElement>, id: TaskId) => {
    const rows = rowsNow()
    const index = rows.findIndex((r) => r.id === id)
    const row = rows[index]
    if (!row) return
    keys(e, {
      ...statusActions(statusOf(row.id), (next) => setStatus(row, next)),
      open: () => open(row.id),
      remind: () => remind(row.id),
      addChild: () => addChild(row),
      addSibling: () => addSibling(row),
      moveUp: () => {
        // Over the previous sibling's whole visible block: index - 1 would land inside an expanded
        // subtree above and drag the row into it.
        let j = index - 1
        while (j > 0 && rows[j]!.depth > row.depth) j--
        // The first under its parent has nowhere to go: ← and → change its level, not these.
        if (rows[j]?.depth === row.depth) move(rows, row.id, j, row.depth)
      },
      moveDown: () => {
        // After the next row's whole visible block, not between it and its first child.
        const next = index + blockLength(rows, index)
        if (rows[next]?.depth === row.depth)
          move(rows, row.id, next + blockLength(rows, next), row.depth)
      },
      ...(moveTo ? { moveTo: () => moveTo(row.id) } : {}),
      indent: () => move(rows, row.id, index, row.depth + 1),
      outdent: () => move(rows, row.id, index, row.depth - 1),
      // Clamped, not wrapping: a jump from bottom to top loses the person's place.
      next: () => focusRow(rows[index + 1]),
      previous: () => focusRow(rows[index - 1]),
      first: () => focusRow(rows[0]),
      last: () => focusRow(rows.at(-1)),
      expand: () => {
        if (row.hasChildren && row.collapsed) toggle(row.id)
        // Its children may all be finished and folded away: the row after is not one of them.
        else if (rows[index + 1]?.parentId === row.id) focusRow(rows[index + 1])
      },
      collapse: () => {
        if (row.hasChildren && !row.collapsed) toggle(row.id)
        else if (row.parentId) focusRow(rows.find((r) => r.id === row.parentId))
      },
    })
  }
}
