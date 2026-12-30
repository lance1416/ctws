import type { UseQueryResult } from '@tanstack/react-query'
import {
  Children,
  createContext,
  isValidElement,
  type ReactNode,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useState,
} from 'react'

type Hold = (part: string, by: string, isHeld: boolean) => void
const HoldContext = createContext<((by: string, isHeld: boolean) => void) | null>(null)

const ShownContext = createContext(true)

/** Whether the part this is in is shown yet: what is not cannot be scrolled to. */
export const useIsShown = () => useContext(ShownContext)

/** Not read yet, and not failed once: how high it will be is not known. */
export const isFirstRead = (q: Pick<UseQueryResult, 'isLoading' | 'failureCount'>) =>
  q.isLoading && q.failureCount === 0

/** In a part of `InOrder`: while true, what is under this part is not shown. */
export function useHoldsBelow(isReading: boolean): void {
  const hold = useContext(HoldContext)
  const by = useId()
  useLayoutEffect(() => {
    if (!isReading) return
    hold?.(by, true)
    return () => hold?.(by, false)
  }, [hold, by, isReading])
}

/** `useHoldsBelow` for as long as this is drawn: beside what stands in for something. */
export function HoldsBelow() {
  useHoldsBelow(true)
  return null
}

/**
 * The parts of a column, each shown once those over it have been read, so that nothing on the page
 * is moved by what comes late. All of them are read at the same time. One that has been shown stays.
 */
export function InOrder({ className, children }: { className?: string; children: ReactNode }) {
  const [held, setHeld] = useState<readonly string[]>([])
  // The parts say so as they are drawn first; until then none is known to wait.
  const [isKnown, setIsKnown] = useState(false)
  useLayoutEffect(() => setIsKnown(true), [])
  const hold = useCallback<Hold>((part, by, isHeld) => {
    const key = `${part} ${by}`
    setHeld((was) => (isHeld ? [...was, key] : was.filter((k) => k !== key)))
  }, [])
  const parts = Children.toArray(children)
  const nameOf = (part: ReactNode, i: number) =>
    (isValidElement(part) ? part.key : null) ?? String(i)
  const reading = parts.findIndex((part, i) =>
    held.some((key) => key.startsWith(`${nameOf(part, i)} `)),
  )
  return (
    <div className={className}>
      {parts.map((part, i) => (
        <Part
          key={nameOf(part, i)}
          name={nameOf(part, i)}
          hold={hold}
          isKnown={isKnown}
          isWaiting={reading !== -1 && i > reading}
        >
          {part}
        </Part>
      ))}
    </div>
  )
}

function Part({
  name,
  hold,
  isKnown,
  isWaiting,
  children,
}: {
  name: string
  hold: Hold
  isKnown: boolean
  isWaiting: boolean
  children: ReactNode
}) {
  const [wasShown, setWasShown] = useState(false)
  if (isKnown && !isWaiting && !wasShown) setWasShown(true)
  const holds = useCallback((by: string, isHeld: boolean) => hold(name, by, isHeld), [hold, name])
  const isHidden = isWaiting && !wasShown
  const isInShown = useIsShown()
  return (
    <HoldContext value={holds}>
      <ShownContext value={isInShown && isKnown && !isHidden}>
        <div hidden={isHidden} className={isHidden ? undefined : 'contents'}>
          {children}
        </div>
      </ShownContext>
    </HoldContext>
  )
}
