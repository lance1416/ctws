import { useEffect } from 'react'
import { useSearchParams } from 'react-router-dom'
import { formatInspect, INSPECT, type Inspected } from '../layout/inspectorAddress'

/**
 * Opens in the inspector what a link named in a page's own way, such as a task by `?task=`: the
 * link's step in the history becomes the inspector's, so Back goes to where the link was.
 */
export function useInspectFromLink(thing: Inspected | null, params: readonly string[]) {
  const [, setParams] = useSearchParams()
  const inspect = thing && formatInspect(thing)
  useEffect(() => {
    if (!inspect) return
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        for (const name of params) next.delete(name)
        next.set(INSPECT, inspect)
        return next
      },
      { replace: true },
    )
  }, [inspect, params, setParams])
}
