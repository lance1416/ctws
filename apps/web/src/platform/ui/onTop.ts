import {
  createContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type RefObject,
} from 'react'
import { isFocusFree } from './focusFree'

/**
 * A pane the inspector may be opened from. One panel shows at a time: while the inspector is over
 * it the pane is not shown, and the inspector has the way back to it.
 */
export type Under = {
  /** What the way back is called. */
  title: string
  /** The thing it shows, as the inspector's address writes it: its own name leads back too. */
  thing?: string
  /**
   * It is in the page's address: takes it out of there, as something opened from the page does. It
   * closes with the inspector; one that is not there, a form or a list, is shown again instead.
   */
  leave?: (address: URLSearchParams) => void
  /** Closes it, and takes the inspector out of the address too when it is there itself. */
  close: () => void
}

type Panel = { id: symbol; under: Under | null }

/** The panels open over the page's right side, the last opened last. */
let panels: readonly Panel[] = []
const watchers = new Set<() => void>()
function put(next: readonly Panel[]) {
  panels = next
  for (const watcher of [...watchers]) watcher()
}
const watch = (watcher: () => void) => {
  watchers.add(watcher)
  return () => void watchers.delete(watcher)
}

const isCovered = (id: symbol) => panels.some((p) => p.id === id) && panels.at(-1)?.id !== id

/**
 * Whether a panel is over the others there: the one opened last is, but a pane that is in the
 * page's address is under them all, for it opens with the page. `shown` names what it shows, null
 * while it is closed; showing another thing, it is opened anew.
 */
export function useIsOnTop(
  shown: string | null,
  under: Under | null = null,
): { isOnTop: boolean; isCoveredNow: () => boolean } {
  const [id] = useState(() => Symbol())
  const latest = useRef(under)
  useLayoutEffect(() => {
    latest.current = under
  })
  const { title, thing } = under ?? {}
  const isInAddress = under?.leave !== undefined
  useLayoutEffect(() => {
    if (shown === null) return
    const mine: Panel = {
      id,
      under: latest.current && {
        ...latest.current,
        close: () => latest.current?.close(),
        ...(isInAddress ? { leave: (address) => latest.current?.leave?.(address) } : {}),
      },
    }
    const others = panels.filter((p) => p.id !== id)
    put(isInAddress ? [mine, ...others] : [...others, mine])
    return () => put(panels.filter((p) => p.id !== id))
  }, [id, shown, title, thing, isInAddress])
  const isOnTop = useSyncExternalStore(watch, () => !isCovered(id))
  return { isOnTop, isCoveredNow: () => isCovered(id) }
}

/** The pane the inspector is over, or, while it is closed, the one that shows. */
export function underNow(): Under | null {
  const inspector = panels.findIndex((p) => p.under === null)
  return (inspector < 0 ? panels.at(-1) : panels[inspector - 1])?.under ?? null
}

export const useUnder = () => useSyncExternalStore(watch, underNow)

/** Inside a pane, and whether something is over it; null on the page and in the inspector. */
export const InPane = createContext<{ isCovered: boolean } | null>(null)

/** A panel shown again has the focus back where it was in it, unless something has it. */
export function useFocusBack(
  panel: RefObject<HTMLElement | null>,
  isOnTop: boolean,
  otherwise: RefObject<HTMLElement | null>,
) {
  const last = useRef<HTMLElement | null>(null)
  const was = useRef(isOnTop)
  useEffect(() => {
    const isBack = isOnTop && !was.current
    was.current = isOnTop
    if (!isBack || !isFocusFree(null)) return
    const at = last.current
    const to = at && panel.current?.contains(at) ? at : otherwise.current
    to?.focus({ preventScroll: true })
  }, [isOnTop, panel, otherwise])
  return (e: { target: EventTarget }) => {
    if (e.target instanceof HTMLElement) last.current = e.target
  }
}
