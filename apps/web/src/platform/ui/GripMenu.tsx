import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import type { DraggableAttributes, DraggableSyntheticListeners } from '@dnd-kit/core'
import { Fragment, useRef, useState, type ComponentPropsWithRef, type KeyboardEvent } from 'react'
import { keyLabel } from '../keyboard/keys'
import { KEY } from './buttonStyles'
import { Grip } from './Grip'
import { MenuContent } from './MenuContent'
import { MENU_ITEM, MENU_SURFACE } from './menuSurface'

/** One thing a grip's menu does; `run` is null where it cannot, which greys it. */
export type GripAct = { label: string; keys?: string; run: (() => void) | null }

type GripProps = Pick<
  ComponentPropsWithRef<'button'>,
  'ref' | 'aria-label' | 'tabIndex' | 'onFocus' | 'className'
> & {
  'data-handle-id'?: string
  /** What `useSortable` gives the row's handle. */
  attributes: DraggableAttributes
  listeners: DraggableSyntheticListeners
  /** The row's own keys, asked before the menu's. */
  onKeys: (e: KeyboardEvent<HTMLButtonElement>) => void
}

/** Up and down a place, the two moves every list has. */
export const upAndDown = (
  step: (by: -1 | 1) => void,
  { first, last }: { first: boolean; last: boolean },
): GripAct[] => [
  { label: 'Move up', keys: 'Alt+↑', run: first ? null : () => step(-1) },
  { label: 'Move down', keys: 'Alt+↓', run: last ? null : () => step(1) },
]

/**
 * The grip a row is dragged by. Pressed without a drag, or with Space, it opens a menu of the same
 * moves, for a hand that cannot drag. `acts` is asked as the menu opens; each list in it is set
 * apart from the one before.
 */
export function GripMenu({
  acts,
  ...grip
}: GripProps & { acts: () => readonly (readonly GripAct[])[] }) {
  const [open, setOpen] = useState(false)
  return (
    <DropdownMenu.Root modal={false} open={open} onOpenChange={setOpen}>
      <DropdownMenu.Trigger asChild>
        <GripButton {...grip} open={open} setOpen={setOpen} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="start" sideOffset={4} className={`${MENU_SURFACE} min-w-48`}>
          {open &&
            acts().map((list, i) => (
              <Fragment key={i}>
                {i > 0 && <DropdownMenu.Separator className="mx-1 my-1 h-px bg-line" />}
                {list.map(({ label, keys, run }) => (
                  <DropdownMenu.Item
                    key={label}
                    disabled={run === null}
                    onSelect={() => run?.()}
                    className={`${MENU_ITEM} data-[disabled]:opacity-50`}
                  >
                    <span className="flex-1">{label}</span>
                    {keys && <kbd className={`${KEY} max-lg:hidden`}>{keyLabel(keys)}</kbd>}
                  </DropdownMenu.Item>
                ))}
              </Fragment>
            ))}
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}

/**
 * The button itself. A menu's own opens as the pointer comes down, which is where a drag starts,
 * and on Enter, which a row may keep for itself: this one opens on the click instead, so those two
 * of the trigger's handlers are left out.
 */
function GripButton({
  attributes,
  listeners,
  onKeys,
  open,
  setOpen,
  onPointerDown: _down,
  onKeyDown: _key,
  ...trigger
}: ComponentPropsWithRef<'button'> &
  Omit<GripProps, keyof ComponentPropsWithRef<'button'>> & {
    open: boolean
    setOpen: (open: boolean) => void
  }) {
  // A press on the grip of an open menu closes it as the pointer comes down: its click stays closed.
  const closing = useRef(false)
  return (
    <button
      type="button"
      {...attributes}
      {...listeners}
      {...trigger}
      onPointerDown={(e) => {
        closing.current = open
        listeners?.onPointerDown?.(e)
      }}
      onKeyDown={onKeys}
      onClick={() => {
        setOpen(!closing.current)
        closing.current = false
      }}
    >
      <Grip />
    </button>
  )
}
