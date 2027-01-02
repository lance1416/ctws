import { type ReactNode, useLayoutEffect, useRef } from 'react'

/**
 * What stays over every page. Its height is told to what is placed against the window under it:
 * a list's own bar, a panel.
 */
export function FrameTop({ children }: { children: ReactNode }) {
  const top = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = top.current
    if (!el) return
    const root = document.documentElement
    const tell = () => root.style.setProperty('--frame-top', `${el.offsetHeight}px`)
    tell()
    const sized = new ResizeObserver(tell)
    sized.observe(el)
    return () => {
      sized.disconnect()
      root.style.removeProperty('--frame-top')
    }
  }, [])
  return (
    <div ref={top} data-frame-top className="shrink-0">
      {children}
    </div>
  )
}
