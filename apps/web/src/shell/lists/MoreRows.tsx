import { useEffect, useRef } from 'react'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { AlertIcon, RetryIcon } from '../../platform/ui/icons'
import { failedWords, loadingWords } from './words'

/** How far over the end the next page is asked for: some twenty rows. */
const AHEAD = '900px'

/**
 * The end of a list read a page at a time: it asks for the next page before it is reached, says
 * what is on its way, and offers to try again when that did not come. Nothing once all is there.
 */
export function MoreRows({
  shown,
  total,
  page,
  loading,
  failed,
  onMore,
}: {
  shown: number
  total: number
  /** How many come at a time. */
  page: number
  loading: boolean
  failed: boolean
  onMore: () => void
}) {
  const row = useRef<HTMLDivElement>(null)
  const more = useRef(onMore)
  useEffect(() => {
    more.current = onMore
  })
  const waits = shown < total && !loading && !failed
  useEffect(() => {
    const el = row.current
    if (!waits || !el || typeof IntersectionObserver === 'undefined') return
    // The page scrolls inside `main`, a window inside its own list: the margin counts from there.
    const near = new IntersectionObserver(
      (seen) => {
        if (seen.some((s) => s.isIntersecting)) more.current()
      },
      { root: el.closest('[data-scrolls], main'), rootMargin: `0px 0px ${AHEAD} 0px` },
    )
    near.observe(el)
    return () => near.disconnect()
  }, [waits, shown])
  if (shown >= total) return null
  return (
    <div
      ref={row}
      className="flex min-h-11 items-center gap-2.5 border-t border-line px-3 text-ui text-muted"
    >
      {failed ? (
        <>
          <p role="alert" className="flex flex-1 items-start gap-2 text-stop-t">
            <AlertIcon size={14} aria-hidden="true" className="mt-0.75 shrink-0" />
            {failedWords(shown, total)}
          </p>
          <button type="button" onClick={onMore} className={`${BUTTON.small} h-7 px-2.5 text-meta`}>
            <RetryIcon size={14} aria-hidden="true" />
            Try again
          </button>
        </>
      ) : (
        <p>{loadingWords(shown, total, page)}</p>
      )}
    </div>
  )
}
