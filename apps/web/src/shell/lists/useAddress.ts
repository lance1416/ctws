import { useLayoutEffect } from 'react'
import { useLocation, useSearchParams } from 'react-router-dom'

/** The address asked for and not there yet, and the page it is of. */
let ahead: { path: string; params: URLSearchParams } | null = null

/**
 * Changes what the address keeps of a list, its search and filters and order, in one step and in
 * place: Back goes past them. A key set to null is taken out. The address follows a moment later,
 * and a change made before then goes on from what the last one asked for.
 */
export function useAddress() {
  const [params, setParams] = useSearchParams()
  const { key, pathname: path } = useLocation()
  useLayoutEffect(() => {
    ahead = null
  }, [key])
  const change = (to: Readonly<Record<string, string | null>>) => {
    const next = new URLSearchParams(ahead?.path === path ? ahead.params : params)
    for (const [name, value] of Object.entries(to))
      if (value === null) next.delete(name)
      else next.set(name, value)
    ahead = { path, params: next }
    setParams(next, { replace: true })
  }
  return [params, change] as const
}
