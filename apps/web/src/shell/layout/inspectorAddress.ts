import { useContext } from 'react'
import { OBJECT_TYPES, type ObjectType } from '@ctws/contracts'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { wake } from '../../platform/ui/behindPanel'
import { InPane, underNow } from '../../platform/ui/onTop'
import { openerNow } from '../../platform/ui/opener'
import type { ListAct } from '../inspector/narrow'

/**
 * The inspector's address: `?inspect=<type>:<id>` on whatever page is open, so a reload
 * brings it back and the page under it stays; `<type>:<id>@<when>` for one occurrence of a series
 * (a meeting's); `list:<name>` for a block's full list. Any other search
 * parameter is left alone.
 */
export const INSPECT = 'inspect'

export type Inspected = { type: ObjectType | 'list'; id: string; at?: string }

export function parseInspect(value: string | null): Inspected | null {
  if (!value) return null
  const colon = value.indexOf(':')
  if (colon < 1) return null
  const type = value.slice(0, colon)
  const [id, at] = value.slice(colon + 1).split('@') as [string, string | undefined]
  if (!id || !(type === 'list' || (OBJECT_TYPES as readonly string[]).includes(type))) return null
  const kind = type as Inspected['type']
  return at ? { type: kind, id, at } : { type: kind, id }
}

export const formatInspect = ({ type, id, at }: Inspected): string =>
  `${type}:${id}${at ? `@${at}` : ''}`

/** A list's things, each once: a task may be in it twice, due and planned on one day. */
export const eachOnce = (things: readonly Inspected[]): readonly Inspected[] => [
  ...new Map(things.map((t) => [formatInspect(t), t])).values(),
]

/** The element that opened the inspector, so closing can hand focus back to it. */
let opener: HTMLElement | null = null
/**
 * What the list or block a thing was opened from, on a page, gives it: its rows, for previous and
 * next, and its action (Remove from Job hunt), which the opened page offers too, as one opened
 * from a list in the inspector does.
 */
type From = {
  act?: ListAct | undefined
  among?: readonly Inspected[] | undefined
  /** Opened from a pane, by what is drawn outside it. */
  isInPane?: boolean
}
let openedWith: (From & { key: string }) | null = null

const isFrom = (thing: Inspected) =>
  openedWith !== null &&
  (openedWith.key === formatInspect(thing) || openedAmong(thing) !== undefined)

/** The rows of the list on the page that the thing shown is one of, if it was opened from it. */
export const openedAmong = (thing: Inspected): readonly Inspected[] | undefined =>
  openedWith?.among?.some((t) => formatInspect(t) === formatInspect(thing))
    ? openedWith.among
    : undefined

/** What the page it was opened from offers to do with the thing shown, if anything. */
export const openedAct = (thing: Inspected): ListAct | null =>
  (isFrom(thing) && openedWith?.act) || null

export function useInspector(): {
  open: Inspected | null
  show: (thing: Inspected, from?: From) => void
  /** What it shows, changed from inside it: the address keeps only the one shown. */
  swap: (thing: Inspected) => void
  close: () => void
  /** Back to the pane it was opened from. */
  uncover: () => void
} {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const open = parseInspect(params.get(INSPECT))
  const inPane = useContext(InPane) !== null
  const withParams = (edit: (next: URLSearchParams) => void, replace = false) => {
    const next = new URLSearchParams(window.location.search)
    edit(next)
    const search = next.toString()
    navigate({ search: search ? `?${search}` : '' }, { replace })
  }
  return {
    open,
    show: (thing, from) => {
      // From inside a pane it takes the pane's place, with the way back; from the page, the pane
      // goes: one panel at a time.
      const under = underNow()
      const isInPane = inPane || from?.isInPane
      if (isInPane && under?.thing === formatInspect(thing)) return
      const pressed = openerNow()()
      opener = pressed instanceof HTMLElement ? pressed : null
      openedWith = from
        ? { key: formatInspect(thing), act: from.act, among: from.among && eachOnce(from.among) }
        : null
      withParams((next) => {
        if (!isInPane) under?.leave?.(next)
        next.set(INSPECT, formatInspect(thing))
      })
    },
    swap: (thing) => withParams((next) => next.set(INSPECT, formatInspect(thing)), true),
    uncover: () => withParams((next) => next.delete(INSPECT)),
    close: () => {
      const under = underNow()
      if (under?.leave) {
        wake()
        opener = null
        under.close()
        return
      }
      withParams((next) => next.delete(INSPECT))
      wake()
      // The page stays where it was scrolled to.
      opener?.focus({ preventScroll: true })
      opener = null
    },
  }
}
