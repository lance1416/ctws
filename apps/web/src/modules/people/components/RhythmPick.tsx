import type { TouchEvery } from '@ctws/contracts'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Fragment } from 'react'
import { useSaveGate } from '../../../platform/http/online'
import { GATED } from '../../../platform/ui/buttonStyles'
import { DoneIcon, ExpandIcon } from '../../../platform/ui/icons'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { rhythmChoices } from '../logic/rhythm'

/** A radio's value is a string: this one is following the circles, or Off where none has any. */
const FOLLOW = 'follow'

/**
 * How often to be in touch, in a box with its list. Following the circles is the list's first row,
 * and the box then says what they say.
 */
export function RhythmPick({
  label,
  own,
  circles,
  onPick,
  small = false,
}: {
  /** What it is of, for a screen reader: "How often", "Keep in touch with Family". */
  label: string
  own: TouchEvery | null
  /** What their circles give; null for none. */
  circles: TouchEvery | null
  onPick: (next: TouchEvery | null) => void
  /** Under a circle's name. */
  small?: boolean
}) {
  // Each choice is saved as it is made: offline it is greyed and says why.
  const save = useSaveGate()
  const { value, said, choices } = rhythmChoices(own, circles)
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger
        {...save.props}
        onPointerDown={(e) => {
          if (!save.online) e.preventDefault()
        }}
        onKeyDown={(e) => {
          if (!save.online && e.key !== 'Tab') e.preventDefault()
        }}
        aria-label={`${label}: ${said}`}
        className={`inline-flex shrink-0 items-center gap-1.5 self-start rounded-control border border-line-strong px-2.5 text-ink hover:bg-hover max-lg:tap ${GATED} ${
          small ? 'h-7 text-meta' : 'h-7.5 text-ui'
        }`}
      >
        {said}
        <ExpandIcon size={12} aria-hidden="true" className="shrink-0 text-muted" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="start" sideOffset={4} className={MENU_SURFACE}>
          <DropdownMenu.RadioGroup value={value ?? FOLLOW}>
            {choices.map((c) => (
              <Fragment key={c.value ?? FOLLOW}>
                <DropdownMenu.RadioItem
                  value={c.value ?? FOLLOW}
                  onSelect={() => {
                    if (c.value !== value) onPick(c.value)
                  }}
                  className={`${MENU_ITEM} pr-3`}
                >
                  <span aria-hidden="true" className="flex w-3.5 shrink-0">
                    {c.value === value && <DoneIcon size={14} />}
                  </span>
                  {c.label}
                </DropdownMenu.RadioItem>
                {circles && c.value === null && (
                  <DropdownMenu.Separator className="my-1 border-t border-line" />
                )}
              </Fragment>
            ))}
          </DropdownMenu.RadioGroup>
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
