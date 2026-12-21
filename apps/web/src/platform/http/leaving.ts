import { useEffect, useEffectEvent } from 'react'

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
