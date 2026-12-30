import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { ICON_BUTTON, KEY } from '../../../platform/ui/buttonStyles'
import { MoreIcon } from '../../../platform/ui/icons'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import type { Action } from '../../../shell/actions'

/** The inspector's "…" on a task: what search offers for it too, from the one list. */
export function TaskMore({ acts }: { acts: readonly Action[] }) {
  return (
    <DropdownMenu.Root modal={false}>
      <DropdownMenu.Trigger aria-label="More" title="More" className={`${ICON_BUTTON} shrink-0`}>
        <MoreIcon size={16} aria-hidden="true" />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="end" sideOffset={4} className={MENU_SURFACE}>
          {acts.map(({ id, label, icon: Icon, keys, stop, run }) => (
            <DropdownMenu.Item
              key={id}
              onSelect={run}
              className={stop ? MENU_ITEM.replace('text-ink', 'text-stop-t') : MENU_ITEM}
            >
              <Icon size={14} aria-hidden="true" className={stop ? '' : 'text-muted'} />
              <span className="flex-1">{label}</span>
              {keys && <kbd className={`${KEY} max-lg:hidden`}>{keys}</kbd>}
            </DropdownMenu.Item>
          ))}
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
