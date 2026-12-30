import { useLayoutEffect, useState, useSyncExternalStore } from 'react'

/** The panels open over the page's right side, the last opened last. */
let panels: readonly symbol[] = []
const watchers = new Set<() => void>()
function put(next: readonly symbol[]) {
  panels = next
  for (const watcher of [...watchers]) watcher()
}
const watch = (watcher: () => void) => {
  watchers.add(watcher)
  return () => void watchers.delete(watcher)
}

/**
 * Whether a panel is over the others there: the one opened last is. `shown` names what it shows,
 * null while it is closed; showing another thing, it is opened anew.
 */
export function useIsOnTop(shown: string | null): boolean {
  const [me] = useState(() => Symbol())
  useLayoutEffect(() => {
    if (shown === null) return
    put([...panels.filter((p) => p !== me), me])
    return () => put(panels.filter((p) => p !== me))
  }, [me, shown])
  return useSyncExternalStore(watch, () => panels.at(-1) === me)
}
