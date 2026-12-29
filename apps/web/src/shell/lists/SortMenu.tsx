import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { DoneIcon, SortIcon } from '../../platform/ui/icons'
import { MenuContent } from '../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'

/** The order a list is in, and the others it can be in. */
export function SortMenu<T extends string>({
  current,
  choices,
  onPick,
}: {
  current: T
  choices: readonly { id: T; label: string }[]
  onPick: (id: T) => void
}) {
  const label = choices.find((c) => c.id === current)?.label
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger className="inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control px-1.5 text-meta whitespace-nowrap hover:bg-hover lg:-mr-1.5 max-lg:h-8 max-lg:tap">
        <SortIcon size={12} aria-hidden="true" className="text-muted" />
        <span className="text-muted">Sort</span>
        <span className="font-medium text-ink">{label}</span>
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="end" sideOffset={4} className={MENU_SURFACE}>
          <DropdownMenu.RadioGroup
            value={current}
            onValueChange={(next) => {
              const picked = choices.find((c) => c.id === next)
              if (picked) onPick(picked.id)
            }}
          >
            {choices.map((c) => (
              <DropdownMenu.RadioItem
                key={c.id}
                value={c.id}
                className={`${MENU_ITEM} justify-between`}
              >
                {c.label}
                <DropdownMenu.ItemIndicator>
                  <DoneIcon size={14} aria-hidden="true" />
                </DropdownMenu.ItemIndicator>
              </DropdownMenu.RadioItem>
            ))}
          </DropdownMenu.RadioGroup>
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
