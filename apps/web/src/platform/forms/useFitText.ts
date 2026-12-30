import { type RefObject, useLayoutEffect } from 'react'

/** A text box as tall as what it says, at the width it has: nothing in it is cut. */
export function useFitText(box: RefObject<HTMLTextAreaElement | null>, text: string): void {
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    let width = 0
    const fit = () => {
      width = el.clientWidth
      el.style.height = '0'
      el.style.height = `${el.scrollHeight}px`
    }
    fit()
    void document.fonts?.ready.then(fit)
    const seen = new ResizeObserver(() => {
      if (el.clientWidth !== width) fit()
    })
    seen.observe(el)
    return () => seen.disconnect()
  }, [box, text])
}
