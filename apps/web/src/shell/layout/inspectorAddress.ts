import { OBJECT_TYPES, type ObjectType } from '@ctws/contracts'
import { useNavigate, useSearchParams } from 'react-router-dom'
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

/** Room under the page's end, so a row near it can be held too; taken off by calling it. */
let takeOffRoom = () => {}

/** As long as a page takes to be laid out again beside the inspector, on a slow computer. */
const SETTLES_MS = 1500

/**
 * Keeps what was pressed where it is on the screen while the page is laid out again: beside the
 * inspector it has fewer columns, and the row would go far up or down it. The page may settle in
 * steps, some with no change in its size, so for a time every frame is looked at too. Until the
 * next press, key or scroll. Where the page ends too soon for that, it is given the room it lacks,
 * until the room is out of sight, the inspector closes, or the page is another.
 */
function holdInPlace(el: HTMLElement) {
  const scroller = el.closest('main')
  if (!scroller) return
  const top = el.getBoundingClientRect().top
  takeOffRoom()
  const off = () => el.getBoundingClientRect().top - top
  const hold = () => {
    if (!el.isConnected || Math.abs(off()) < 1) return
    scroller.scrollTop += off()
    const lacks = off()
    if (lacks < 1) return
    const to = scroller.scrollTop + lacks
    giveRoom(scroller, lacks)
    scroller.scrollTop = to
  }
  hold()
  const laidOut = new ResizeObserver(hold)
  for (const part of scroller.children) laidOut.observe(part)
  const last = performance.now() + SETTLES_MS
  const eachFrame = (now: number) => {
    hold()
    if (now < last) frame = requestAnimationFrame(eachFrame)
  }
  let frame = requestAnimationFrame(eachFrame)
  const until = new AbortController()
  const end = () => {
    laidOut.disconnect()
    cancelAnimationFrame(frame)
    until.abort()
  }
  for (const input of ['pointerdown', 'keydown', 'wheel', 'touchmove'])
    window.addEventListener(input, end, { capture: true, passive: true, signal: until.signal })
}

/** So much more room under the page's end than it has. */
function giveRoom(scroller: HTMLElement, more: number) {
  const has = parseFloat(getComputedStyle(scroller).paddingBottom)
  takeOffRoom()
  const room = has + more - parseFloat(getComputedStyle(scroller).paddingBottom)
  scroller.style.paddingBottom = `${has + more}px`
  const page = window.location.pathname
  const check = () => {
    const under = scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop
    if (window.location.pathname !== page || under >= room) takeOffRoom()
  }
  const changed = new ResizeObserver(check)
  for (const part of scroller.children) changed.observe(part)
  scroller.addEventListener('scroll', check, { passive: true })
  takeOffRoom = () => {
    changed.disconnect()
    scroller.removeEventListener('scroll', check)
    scroller.style.paddingBottom = ''
    takeOffRoom = () => {}
  }
}

/** The element that opened the inspector, so closing can hand focus back to it. */
let opener: HTMLElement | null = null
/**
 * The action of the list or block a thing was opened from, from a page (Remove from Job hunt):
 * the opened page offers it too, as one opened from a list in the inspector does.
 */
let openedWith: { key: string; act: ListAct } | null = null

/** What the page it was opened from offers to do with the thing shown, if anything. */
export const openedAct = (thing: Inspected): ListAct | null =>
  openedWith?.key === formatInspect(thing) ? openedWith.act : null

export function useInspector(): {
  open: Inspected | null
  show: (thing: Inspected, act?: ListAct) => void
  /** What it shows, changed from inside it: the address keeps only the one shown. */
  swap: (thing: Inspected) => void
  close: () => void
} {
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const open = parseInspect(params.get(INSPECT))
  const withParams = (edit: (next: URLSearchParams) => void, replace = false) => {
    const next = new URLSearchParams(window.location.search)
    edit(next)
    const search = next.toString()
    navigate({ search: search ? `?${search}` : '' }, { replace })
  }
  return {
    open,
    show: (thing, act) => {
      const from = openerNow()()
      opener = from instanceof HTMLElement ? from : null
      if (opener) holdInPlace(opener)
      openedWith = act ? { key: formatInspect(thing), act } : null
      withParams((next) => next.set(INSPECT, formatInspect(thing)))
    },
    swap: (thing) => withParams((next) => next.set(INSPECT, formatInspect(thing)), true),
    close: () => {
      withParams((next) => next.delete(INSPECT))
      opener?.focus()
      if (opener) holdInPlace(opener)
      else takeOffRoom()
      opener = null
    },
  }
}
