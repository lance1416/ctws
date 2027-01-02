import { useEffect, useEffectEvent } from 'react'

/**
 * Has the browser ask before the page goes, whenever `wouldLose` says that words written would go
 * with it. Until what is returned is called: held only while there is something unsaved, since a
 * page that may ask is not kept for the way back.
 */
export function askBeforeGoing(wouldLose: () => boolean): () => void {
  const ask = (e: BeforeUnloadEvent) => {
    if (!isLetGo && wouldLose()) e.preventDefault()
  }
  window.addEventListener('beforeunload', ask)
  return () => window.removeEventListener('beforeunload', ask)
}

let isLetGo = false

/** Leaves the page by `go` without the browser's question: the person has been asked already. */
export function goUnasked(go: () => void): void {
  isLetGo = true
  // Kept whole by the browser and shown again, the page asks as before.
  window.addEventListener('pageshow', () => (isLetGo = false), { once: true })
  go()
}

/** What takes the words still being typed as the page goes, and what sends after them. */
const [taking, sending] = [new Set<() => void>(), new Set<() => void>()]
// One listener for both, so their order is not that in which they were added.
function onPageHide() {
  for (const run of [...taking, ...sending])
    try {
      run()
    } catch (error) {
      // The others still have words to send.
      reportError(error)
    }
}
function atGoing(all: Set<() => void>, run: () => void): () => void {
  window.addEventListener('pagehide', onPageHide)
  all.add(run)
  return () => void all.delete(run)
}

/**
 * Has `send` run as the page goes, after what is still being typed (`useLeaving`) was taken. Until
 * what is returned is called.
 */
export const onGoing = (send: () => void): (() => void) => atGoing(sending, send)

/**
 * Runs `save` when the page may not come back: it is hidden (another tab, another app), or it is
 * going (`going`: closed, reloaded, left for another site), when nothing waiting its turn will
 * run. Leaving can call it twice, hidden and going, in either order.
 */
export function useLeaving(save: (going: boolean) => void) {
  const onHidden = useEffectEvent(() => {
    if (document.visibilityState === 'hidden') save(false)
  })
  const going = useEffectEvent(() => save(true))
  useEffect(() => {
    document.addEventListener('visibilitychange', onHidden)
    const stop = atGoing(taking, () => going())
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      stop()
    }
  }, [])
}
