import { type TaskStatus, type TaskId } from '@ctws/contracts'
import type { StatusMove } from '../../logic/status'
import type { KeyboardEvent } from 'react'
import { useKeyTable } from '../../../../platform/keyboard/keyTable'
import { statusActions, TREE_KEYS } from '../../logic/keys'
import { deleteOf, moveOf, remindOf, statusToDo } from '../../logic/toDo'
import { NewIcon } from '../../../../platform/ui/icons'
import { useActions } from '../../../../shell/actions'
import { blockLength, type FlatRow } from '../../logic/tree/flatten'

/** Drops `id` at `slot` (an index into `rows`) at `depth`, as a drag would. */
type Move = (rows: readonly FlatRow[], id: TaskId, slot: number, depth: number) => void

/** The moves of one row, by a key or its grip's menu; null where it cannot go that way. */
export function treeMoves(rows: readonly FlatRow[], id: TaskId, move: Move) {
  const index = rows.findIndex((r) => r.id === id)
  const row = rows[index]
  if (!row) return null
  // Over the previous sibling's whole visible block: index - 1 would land inside an expanded
  // subtree above and drag the row into it.
  let above = index - 1
  while (above > 0 && rows[above]!.depth > row.depth) above--
  // After the next row's whole visible block, not between it and its first child.
  const below = index + blockLength(rows, index)
  return {
    // The first under its parent has nowhere to go: ← and → change its level, not these.
    up: rows[above]?.depth === row.depth ? () => move(rows, id, above, row.depth) : null,
    down:
      rows[below]?.depth === row.depth
        ? () => move(rows, id, below + blockLength(rows, below), row.depth)
        : null,
    indent: () => move(rows, id, index, row.depth + 1),
    outdent: () => move(rows, id, index, row.depth - 1),
  }
}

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
  select,
  toggle,
  focusRow,
  moveTo,
  remind,
  menu,
  selected,
}: {
  rows: () => readonly FlatRow[]
  statusOf: (id: TaskId) => TaskStatus
  setStatus: (row: FlatRow, status: StatusMove) => void
  open: (id: TaskId) => void
  addChild: (row: FlatRow) => void
  addSibling: (row: FlatRow) => void
  move: Move
  /** Picks this row for a change to many, or puts it back. */
  select: (id: TaskId) => void
  toggle: (id: TaskId) => void
  /** Focuses this row, if there is one. */
  focusRow: (row: FlatRow | undefined) => void
  /** Opens Move to… for this row; only the inbox's rows have it. */
  moveTo?: ((id: TaskId) => void) | undefined
  /** Opens Remind me for this row. */
  remind: (id: TaskId) => void
  /** Opens this row's "…"; none where the rows have none. */
  menu?: ((id: TaskId) => void) | undefined
  /**
   * The row with the focus, for search: its name, its Move to… and its Delete…, and whether a new
   * row can go beside and under it.
   */
  selected: () => {
    id: TaskId
    title: string
    moveTo: () => void
    /** None in a list whose rows' "…" has none. */
    remove?: () => void
    grows: boolean
  } | null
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
        ...(it.remove ? [deleteOf(it.remove)] : []),
      ],
    }
  })

  return (e: KeyboardEvent<HTMLButtonElement>, id: TaskId) => {
    const rows = rowsNow()
    const index = rows.findIndex((r) => r.id === id)
    const row = rows[index]
    const moves = treeMoves(rows, id, move)
    if (!row || !moves) return
    keys(e, {
      ...statusActions(statusOf(row.id), (next) => setStatus(row, next)),
      open: () => open(row.id),
      remind: () => remind(row.id),
      addChild: () => addChild(row),
      addSibling: () => addSibling(row),
      moveUp: () => moves.up?.(),
      moveDown: () => moves.down?.(),
      indent: moves.indent,
      outdent: moves.outdent,
      select: () => select(row.id),
      ...(menu ? { menu: () => menu(row.id) } : {}),
      ...(moveTo ? { moveTo: () => moveTo(row.id) } : {}),
      // Past its ends to the list after or before it on the page, if there is one; never round.
      next: () => (index + 1 < rows.length ? focusRow(rows[index + 1]) : false),
      previous: () => (index > 0 ? focusRow(rows[index - 1]) : false),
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
