import { useEffect, useState } from 'react'

/**
 * True once `on` has held for `ms`, from mount where it is always so: nothing is drawn for a load's
 * first 300 ms.
 */
export function useDelayed(ms = 300, on = true): boolean {
  const [passed, setPassed] = useState(false)
  useEffect(() => {
    if (!on) return
    const timer = setTimeout(() => setPassed(true), ms)
    return () => {
      clearTimeout(timer)
      setPassed(false)
    }
  }, [ms, on])
  return on && passed
}
