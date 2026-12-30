import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import type { Choice } from '../ui/inline'
import { MenuContent } from '../ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../ui/menuSurface'
import { MenuTick } from '../ui/MenuTick'
import type { InBox } from './ValueBox'

/** A radio's value is a string: this one is the choice of nothing. */
const NOTHING = '\u0000nothing'

/** A value of a few while it is chosen: the list under it, open; one picked is saved. */
export function ChoiceBox<T extends string | null>({
  label,
  describedBy,
  done,
  value,
  choices,
  onSave,
}: InBox & { value: T; choices: readonly Choice<T>[]; onSave: (next: T) => void }) {
  return (
    <DropdownMenu.Root open modal={false} onOpenChange={(open) => !open && done(true)}>
      <DropdownMenu.Trigger
        aria-label={label}
        aria-describedby={describedBy}
        className="flex min-h-8 min-w-0 items-center px-2.5 text-ui text-ink max-lg:min-h-11"
      >
        {choices.find((c) => c.value === value)?.label ?? label}
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="start" sideOffset={4} aria-label={label} className={MENU_SURFACE}>
          <DropdownMenu.RadioGroup value={value ?? NOTHING}>
            {choices.map((c) => (
              <DropdownMenu.RadioItem
                key={c.value ?? NOTHING}
                value={c.value ?? NOTHING}
                onSelect={() => {
                  if (c.value !== value) onSave(c.value)
                }}
                className={MENU_ITEM}
              >
                <span className="truncate">{c.label}</span>
                {/* The radio says it is checked. */}
                {c.value === value && (
                  <span aria-hidden="true" className="contents">
                    <MenuTick />
                  </span>
                )}
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
