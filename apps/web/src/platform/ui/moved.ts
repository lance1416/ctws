import { arrayMove } from '@dnd-kit/sortable'

type Listed = { id?: string }
type Id = string | number

/** The one dragged, put where the one it was dropped on is. */
export function moveTo<T extends Listed>(list: T[], id: Id, over: Id): T[] {
  const from = list.findIndex((e) => e.id === id)
  const to = list.findIndex((e) => e.id === over)
  return from < 0 || to < 0 ? list : arrayMove(list, from, to)
}

/** One moved a place up or down; at the end it stays. */
export function moveBy<T extends Listed>(list: T[], id: Id, step: -1 | 1): T[] {
  const from = list.findIndex((e) => e.id === id)
  const to = from + step
  return from < 0 || to < 0 || to >= list.length ? list : arrayMove(list, from, to)
}
