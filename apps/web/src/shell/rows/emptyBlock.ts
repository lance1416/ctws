import { createContext, useContext, useLayoutEffect } from 'react'

/** How a block on Today's right tells the page that it has nothing. */
export const SaysEmpty = createContext<(empty: boolean) => void>(() => {})

/**
 * A block on Today's right with nothing in it draws nothing: the page names it in one line with the
 * others. Not while it is still being read, nor when it could not be.
 */
export function useSaysEmpty(empty: boolean): void {
  const say = useContext(SaysEmpty)
  // Before the paint: neither an empty head nor a gap is seen.
  useLayoutEffect(() => say(empty), [say, empty])
}
