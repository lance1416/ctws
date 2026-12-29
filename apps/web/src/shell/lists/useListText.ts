import { useState } from 'react'
import { useSearchParams } from 'react-router-dom'

const KEY = 'q'

/** A page's search: what is typed, at once, and what the address says, which the list goes by. */
export type ListText = {
  /** The box's words. */
  typed: string
  /** What the list is searched by: the address's words, spaces at the ends aside. */
  text: string
  type: (next: string) => void
  /** The box left: from here it says what the address does. */
  settle: () => void
}

/**
 * What an area's list is searched by, kept in the address (`?q=`) so Back and a refresh keep it.
 * The address follows the box a moment later, so until it has caught up the box says what was
 * typed.
 */
export function useListText(): ListText {
  const [params, setParams] = useSearchParams()
  const said = params.get(KEY) ?? ''
  const [ahead, setAhead] = useState<string | null>(null)
  if (ahead === said) setAhead(null)
  return {
    typed: ahead ?? said,
    text: said.trim(),
    type: (next) => {
      setAhead(next)
      setParams(
        (was) => {
          const to = new URLSearchParams(was)
          if (next === '') to.delete(KEY)
          else to.set(KEY, next)
          return to
        },
        { replace: true },
      )
    },
    settle: () => setAhead(null),
  }
}
