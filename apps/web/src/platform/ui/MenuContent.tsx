import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useRef, type ComponentProps } from 'react'
import { buttonOf, giveBack } from './opener'
import { LAYER } from './layers'
import { usePhone } from './phone'

/** Its touch ends in no click, on the page behind either, where the cover is gone by then. */
const takesTouch = (el: HTMLElement | null) =>
  el?.addEventListener('touchend', (e) => e.cancelable && e.preventDefault(), { passive: false })

/**
 * What a menu's button opens. The focus goes back to the button a moment after the menu closes, but
 * not from what has taken it since: the menu opened again, or what its item opened. On a desk a
 * press elsewhere leaves the focus to where it was pressed; on a phone that press only closes,
 * as a cover under the menu takes it.
 */
export function MenuContent({
  onCloseAutoFocus,
  onInteractOutside,
  ...rest
}: ComponentProps<typeof DropdownMenu.Content>) {
  const phone = usePhone()
  const outside = useRef(false)
  const menu = (
    <DropdownMenu.Content
      {...rest}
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
  if (!phone) return menu
  return (
    <>
      <div
        ref={takesTouch}
        aria-hidden="true"
        className={`pointer-events-auto fixed inset-0 ${LAYER.menu}`}
      />
      {menu}
    </>
  )
}
