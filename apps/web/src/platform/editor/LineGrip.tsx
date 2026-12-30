import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useEffect, useRef, useState } from 'react'
import { FORMAT_ICON, KIND_ICON, DeleteIcon } from '../ui/icons'
import { keyLabel } from '../keyboard/keys'
import { Grip } from '../ui/Grip'
import { KEY } from '../ui/buttonStyles'
import { MenuContent } from '../ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../ui/menuSurface'
import type { LineLink } from './focused'
import { LINK_KEYS, TASK_KEYS } from './noteKeys'

/**
 * The grip to the left of the line being written in, and what can be done with that line. Not on a
 * phone, whose row over the keyboard has the line's marks.
 */
export function LineGrip({
  at,
  canMake,
  onMake,
  link,
  canMark,
  onHeading,
  onList,
  onDelete,
  onClosed,
}: {
  /** The line's place in the editor's box; null while nothing is being written. */
  at: { top: number; height: number } | null
  canMake: () => boolean
  onMake: () => void
  link: () => LineLink | null
  /** Whether the line can be a heading or a list item. */
  canMark: () => boolean
  onHeading: () => void
  onList: () => void
  onDelete: () => void
  /** The menu is gone: the cursor goes back to the text. */
  onClosed: () => void
}) {
  const [open, setOpen] = useState(false)
  // Its menu takes the focus from the text: the grip stays where it was while it is open.
  /** Done once the focus is back in the text: a window it opens hands it back there in turn. */
  const next = useRef<(() => void) | null>(null)
  const [last, setLast] = useState(at)
  useEffect(() => {
    if (at) setLast(at)
  }, [at])
  const place = at ?? (open ? last : null)
  if (!place) return null
  const makes = open && canMake()
  const links = open ? link() : null
  const marks = open && canMark()
  const row = (label: string, Icon: typeof DeleteIcon, run: () => void, keys?: string) => (
    <DropdownMenu.Item onSelect={run} className={MENU_ITEM}>
      <Icon size={14} aria-hidden="true" className="shrink-0 text-muted" />
      <span className="flex-1">{label}</span>
      {keys && <kbd className={`${KEY} ml-4`}>{keyLabel(keys)}</kbd>}
    </DropdownMenu.Item>
  )
  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger
        aria-label="This line"
        title="This line"
        // The line's key and search do the same: Tab goes from the text on past it.
        tabIndex={-1}
        onMouseDown={(e) => e.preventDefault()}
        // As narrow as a card's edge leaves; what can be pressed is wider.
        style={{ top: place.top, height: place.height }}
        className="absolute -left-4 grid w-2 place-items-center rounded-small text-muted before:absolute before:right-0 before:-left-2 before:inset-y-0 hover:text-ink aria-expanded:text-ink max-lg:hidden"
      >
        <Grip />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent
          align="start"
          sideOffset={4}
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            onClosed()
            next.current?.()
            next.current = null
          }}
          className={MENU_SURFACE}
        >
          {makes && row('Make a task', KIND_ICON.task, onMake, TASK_KEYS)}
          {links && row(links.label, FORMAT_ICON.link, () => (next.current = links.run), LINK_KEYS)}
          {marks && row('Turn into heading', FORMAT_ICON.heading, onHeading)}
          {marks && row('Turn into list', FORMAT_ICON.list, onList)}
          {row('Delete line', DeleteIcon, onDelete)}
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
