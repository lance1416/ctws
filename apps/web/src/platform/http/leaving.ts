import { useEffect, useEffectEvent } from 'react'

/**
 * Has the browser ask before the page goes, whenever `wouldLose` says that words written would go
 * with it. Until what is returned is called: held only while there is something unsaved, since a
 * page that may ask is not kept for the way back.
 */
export function askBeforeGoing(wouldLose: () => boolean): () => void {
  const ask = (e: BeforeUnloadEvent) => {
    if (wouldLose()) e.preventDefault()
  }
  window.addEventListener('beforeunload', ask)
  return () => window.removeEventListener('beforeunload', ask)
}

/**
 * Runs `save` when the page may not come back: it is hidden (another tab, another app), or it is
 * going (`going`: closed, reloaded, left for another site), when nothing waiting its turn will
 * run. Leaving can call it twice, hidden and going, in either order.
 */
export function useLeaving(save: (going: boolean) => void) {
  const onHidden = useEffectEvent(() => {
    if (document.visibilityState === 'hidden') save(false)
  })
  const onGoing = useEffectEvent(() => save(true))
  useEffect(() => {
    document.addEventListener('visibilitychange', onHidden)
    window.addEventListener('pagehide', onGoing)
    return () => {
      document.removeEventListener('visibilitychange', onHidden)
      window.removeEventListener('pagehide', onGoing)
    }
  }, [])
}
