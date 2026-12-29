import { type RefObject, useEffect, useState } from 'react'

/** Whether the page has been scrolled so far that `el` is all above its first `under` pixels. */
export function useScrolledPast(el: RefObject<HTMLElement | null>, under = 0): boolean {
  const [past, setPast] = useState(false)
  useEffect(() => {
    const seen = el.current
    // Not in the unit tests' DOM.
    if (!seen || typeof IntersectionObserver === 'undefined') return
    const watch = new IntersectionObserver(
      (entries) => {
        const last = entries.at(-1)
        // Not drawn at all (a wider or a narrower window's), it is not scrolled past.
        if (last) setPast(!last.isIntersecting && last.boundingClientRect.width > 0)
      },
      { root: seen.closest('main'), rootMargin: `-${under}px 0px 1000000px 0px` },
    )
    watch.observe(seen)
    return () => watch.disconnect()
  }, [el, under])
  return past
}
