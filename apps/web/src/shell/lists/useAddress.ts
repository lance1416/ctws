import { useSearchParams } from 'react-router-dom'

/**
 * Changes what the address keeps of a list, its search and filters and order, in one step and in
 * place: Back goes past them. A key set to null is taken out.
 */
export function useAddress() {
  const [params, setParams] = useSearchParams()
  const change = (to: Readonly<Record<string, string | null>>) =>
    setParams(
      (was) => {
        const next = new URLSearchParams(was)
        for (const [key, value] of Object.entries(to))
          if (value === null) next.delete(key)
          else next.set(key, value)
        return next
      },
      { replace: true },
    )
  return [params, change] as const
}
