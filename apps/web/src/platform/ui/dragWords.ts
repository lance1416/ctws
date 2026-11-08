import type { Announcements, ScreenReaderInstructions } from '@dnd-kit/core'

/**
 * Where a dragged thing is: the column, folder or parent it is in, by name, and its place there.
 * A list of one kind has no column to name.
 */
export type DragPlace = { in: string | null; at: number; of: number }

const said = (p: DragPlace) => `${p.in === null ? '' : `${p.in}, `}${p.at} of ${p.of}`

/** What a drag handle says it does, before it is picked up. */
export const DRAG_INSTRUCTIONS: ScreenReaderInstructions = {
  draggable: 'Press Space to pick up. Arrow keys move it, Space drops it, Esc cancels.',
}

/** "Repository, moved to 2 of 5.": a move made with Alt and an arrow, said as a drop is. */
export const movedWords = (name: string, to: DragPlace) => `${name}, moved to ${said(to)}.`

/**
 * What a screen reader is told through a drag: what was picked up and from where, each new place
 * it is over (once), where it was dropped, or that it went back. Things and places by their names,
 * never their ids. `refused` is the reason a drop there is not taken, said in its place.
 */
export function dragAnnouncements({
  name,
  placeOf,
  from,
  refused = () => null,
}: {
  name: (id: string) => string
  /** Where the thing would go, over this target. */
  placeOf: (activeId: string, overId: string) => DragPlace | null
  /** Where the thing was picked up. */
  from: (id: string) => DragPlace | null
  refused?: (activeId: string, overId: string) => string | null
}): Announcements {
  const back = (id: string) => {
    const p = from(id)
    if (!p) return ''
    return p.in === null ? ` Still ${p.at} of ${p.of}.` : ` Still in ${said(p)}.`
  }
  return {
    onDragStart: ({ active }) => {
      const p = from(String(active.id))
      return `Picked up ${name(String(active.id))}.${p ? ` ${p.in === null ? '' : 'In '}${said(p)}.` : ''}`
    },
    onDragOver: ({ active, over }) => {
      if (!over) return undefined
      const no = refused(String(active.id), String(over.id))
      if (no) return no
      const p = placeOf(String(active.id), String(over.id))
      return p ? `${said(p)}.` : undefined
    },
    onDragEnd: ({ active, over }) => {
      const id = String(active.id)
      const no = over ? refused(id, String(over.id)) : null
      if (no) return no
      const to = over ? placeOf(id, String(over.id)) : null
      const was = from(id)
      if (!to || (was && to.in === was.in && to.at === was.at))
        return `${name(id)} dropped.${back(id)}`
      return `${name(id)} moved to ${said(to)}.`
    },
    onDragCancel: ({ active }) => {
      const id = String(active.id)
      const p = from(id)
      const where = !p ? '' : p.in === null ? ` at ${p.at} of ${p.of}` : ` in ${p.in}`
      return `Cancelled. ${name(id)} is back${where}.`
    },
  }
}
