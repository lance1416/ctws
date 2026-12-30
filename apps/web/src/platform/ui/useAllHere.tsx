import { useRef, useState, type ReactNode, type RefObject } from 'react'
import { flushSync } from 'react-dom'
import { BUTTON } from './buttonStyles'
import { ExpandIcon } from './icons'

/**
 * A block that opens its whole list in its own place, where there is no page that has it: "All N"
 * in its head, then "Show fewer". `place` goes round the block.
 */
export function useAllHere(count: number): {
  whole: boolean
  place: RefObject<HTMLDivElement | null>
  button: ReactNode
} {
  const [whole, setWhole] = useState(false)
  const place = useRef<HTMLDivElement>(null)
  // Either press takes its own button away: the focus goes to the block's name.
  const show = (next: boolean) => {
    flushSync(() => setWhole(next))
    const name = place.current?.querySelector('h2')
    name?.setAttribute('tabindex', '-1')
    name?.focus()
  }
  return {
    whole,
    place,
    button: (
      <button
        type="button"
        onClick={() => show(!whole)}
        className={
          whole
            ? BUTTON.inline
            : 'mr-1.5 inline-flex items-center gap-1 text-meta text-muted hover:text-ink max-lg:tap'
        }
      >
        {whole ? 'Show fewer' : `All ${count}`}
        {!whole && <ExpandIcon size={12} aria-hidden="true" />}
      </button>
    ),
  }
}
