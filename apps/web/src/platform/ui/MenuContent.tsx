import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useRef, type ComponentProps } from 'react'
import { buttonOf, giveBack } from './opener'
import { usePhone } from './phone'
import { PhoneCover } from './PhoneCover'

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
  return (
    <>
      <PhoneCover />
      {menu}
    </>
  )
}
