import type { Announcements, ScreenReaderInstructions } from '@dnd-kit/core'

/**
 * Where a dragged thing is: the column, folder or parent it is in, by name, and its place there.
 * A list of one kind has no column to name; a folder keeps its own order, so has no place in it.
 */
export type DragPlace =
  { in: string; at?: never; of?: never } | { in: string | null; at: number; of: number }

const said = (p: DragPlace) =>
  [p.in, p.at === undefined ? null : `${p.at} of ${p.of}`].filter((x) => x !== null).join(', ')

// The place last said while over things: the same place is not said twice in one drag.
let lastOver: string | undefined

/** What a drag handle says it does, before it is picked up. */
export const DRAG_INSTRUCTIONS: ScreenReaderInstructions = {
  draggable: 'Press Space to pick up. Arrow keys move it, Space drops it, Esc cancels.',
}

/** The same for a list moved by its own keys and its grip's menu. */
export const STEP_INSTRUCTIONS: ScreenReaderInstructions = {
  draggable: 'Alt and the up or down arrow move it. Space opens a menu that moves it too.',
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
  /** Over nothing (`null`) too: a place can be told from the pointer rather than a target. */
  refused?: (activeId: string, overId: string | null) => string | null
}): Announcements {
  const back = (id: string) => {
    const p = from(id)
    if (!p) return ''
    return p.in === null ? ` Still ${said(p)}.` : ` Still in ${said(p)}.`
  }
  return {
    onDragStart: ({ active }) => {
      lastOver = undefined
      const p = from(String(active.id))
      return `Picked up ${name(String(active.id))}.${p ? ` ${p.in === null ? '' : 'In '}${said(p)}.` : ''}`
    },
    onDragOver: ({ active, over }) => {
      if (!over) return undefined
      const no = refused(String(active.id), String(over.id))
      const p = placeOf(String(active.id), String(over.id))
      const words = no ?? (p ? `${said(p)}.` : undefined)
      if (words === lastOver) return undefined
      lastOver = words
      return words
    },
    onDragEnd: ({ active, over }) => {
      const id = String(active.id)
      const no = refused(id, over ? String(over.id) : null)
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
