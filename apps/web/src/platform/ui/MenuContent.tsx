import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useLayoutEffect, useRef, useState, type ComponentProps } from 'react'
import { buttonOf, giveBack } from './opener'
import { usePhone } from './phone'
import { PhoneCover } from './PhoneCover'
import { EDGE, floorOf } from './useUnder'

/** What a menu keeps free at the window's edges, and of the bar along its foot. */
const kept = () => ({
  top: EDGE,
  left: EDGE,
  right: EDGE,
  bottom: Math.max(0, window.innerHeight - floorOf()) + EDGE,
})

/** A menu too tall for above and below its button goes beside it, where it has the whole window. */
function useBeside(gap: number) {
  const box = useRef<HTMLDivElement>(null)
  const [beside, setBeside] = useState<'left' | 'right' | null>(null)
  useLayoutEffect(() => {
    const el = box.current
    const from = buttonOf(el)?.getBoundingClientRect()
    if (!el || !from) return
    const { top, bottom } = kept()
    const room = Math.max(from.top - top, window.innerHeight - bottom - from.bottom) - gap
    if (el.scrollHeight <= room) return
    const width = el.offsetWidth + gap + EDGE
    if (from.left >= width) setBeside('left')
    else if (document.documentElement.clientWidth - from.right >= width) setBeside('right')
  }, [gap])
  return { box, beside }
}

/**
 * What a menu's button opens: below it, above it where there is no room, or beside it. The focus goes back to the button a moment after the menu closes, but
 * not from what has taken it since: the menu opened again, or what its item opened. On a desk a
 * press elsewhere leaves the focus to where it was pressed; on a phone that press only closes,
 * as a cover under the menu takes it.
 */
export function MenuContent({
  onCloseAutoFocus,
  onInteractOutside,
  sideOffset = 0,
  ...rest
}: ComponentProps<typeof DropdownMenu.Content>) {
  const phone = usePhone()
  const outside = useRef(false)
  const { box, beside } = useBeside(sideOffset)
  const menu = (
    <DropdownMenu.Content
      collisionPadding={kept()}
      sideOffset={sideOffset}
      {...rest}
      {...(beside && { side: beside, align: 'start' })}
      ref={box}
      onInteractOutside={(e) => {
        onInteractOutside?.(e)
        outside.current = true
      }}
      onCloseAutoFocus={(e) => {
        onCloseAutoFocus?.(e)
        if (!e.defaultPrevented && (phone || !outside.current))
          giveBack(buttonOf(e.currentTarget as Element))
        outside.current = false
        e.preventDefault()
      }}
    />
  )
  return (
    <>
      <PhoneCover />
      {menu}
    </>
  )
}

/** What a menu's own row opens, beside it. */
export function SubMenuContent(props: ComponentProps<typeof DropdownMenu.SubContent>) {
  return <DropdownMenu.SubContent sideOffset={4} collisionPadding={kept()} {...props} />
}
