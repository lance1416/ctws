import { useEffect, useEffectEvent } from 'react'

/**
 * Esc puts away a tip that lies over the page, wherever the focus is. `alone`: that Esc does
 * nothing else, for a tip in a box that Esc would close.
 */
export function useEscHides(shown: boolean, hide: () => void, { alone = false } = {}): void {
  const onEsc = useEffectEvent((e: KeyboardEvent) => {
    if (e.key !== 'Escape') return
    hide()
    if (!alone) return
    e.preventDefault()
    e.stopPropagation()
  })
  useEffect(() => {
    if (!shown) return
    const on = (e: KeyboardEvent) => onEsc(e)
    document.addEventListener('keydown', on, true)
    return () => document.removeEventListener('keydown', on, true)
  }, [shown])
}
