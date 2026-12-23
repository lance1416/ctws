import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useRef, type ComponentProps } from 'react'
import { isFocusFree } from './focusFree'

/**
 * What a menu's button opens. The focus goes back to the button a moment after the menu closes, but
 * not from what has taken it since: the menu opened again, or what its item opened.
 */
export function MenuContent({
  onCloseAutoFocus,
  onInteractOutside,
  ...rest
}: ComponentProps<typeof DropdownMenu.Content>) {
  // Closed by a press elsewhere, the menu leaves the focus alone by itself.
  const outside = useRef(false)
  return (
    <DropdownMenu.Content
      {...rest}
      onInteractOutside={(e) => {
        onInteractOutside?.(e)
        outside.current = true
      }}
      onCloseAutoFocus={(e) => {
        onCloseAutoFocus?.(e)
        if (!outside.current && !isFocusFree(null)) e.preventDefault()
        outside.current = false
      }}
    />
  )
}
