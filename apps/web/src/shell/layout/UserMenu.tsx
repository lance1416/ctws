import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { Link } from 'react-router-dom'
import { Avatar } from '../../platform/ui/Avatar'
import { KEY } from '../../platform/ui/buttonStyles'
import { KeyboardIcon, SETTINGS_ICON, SignOutIcon } from '../../platform/ui/icons'
import { MenuContent } from '../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'
import { initialsOf, useMe } from '../auth/useMe'
import { settingsPath } from '../settings/paths'

/** Who is signed in, then the settings, the key list and signing out, each with its key. */
export function UserMenu({ onHelp, onLogout }: { onHelp: () => void; onLogout: () => void }) {
  const me = useMe().data
  if (!me) return null
  const name = me.name ?? me.email
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger
        data-testid="current-user"
        aria-label={`Account: ${name}`}
        className="inline-grid size-8 place-items-center rounded-full hover:opacity-85"
      >
        <Avatar initials={initialsOf(me)} photo={me.avatarId} size={32} />
      </DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <MenuContent align="end" sideOffset={6} className={`${MENU_SURFACE} w-62`}>
          <div className="flex items-center gap-2.5 px-2 py-2">
            <Avatar initials={initialsOf(me)} photo={me.avatarId} size={32} />
            <div className="flex min-w-0 flex-col">
              <span className="truncate text-ui font-medium text-ink">{name}</span>
              {me.username && <span className="truncate text-meta text-muted">@{me.username}</span>}
            </div>
          </div>
          <DropdownMenu.Separator className="my-1 h-px bg-line" />
          <DropdownMenu.Item asChild className={MENU_ITEM}>
            <Link to={settingsPath('profile')}>
              <SETTINGS_ICON.profile size={16} aria-hidden="true" className="text-muted" />
              <span className="flex-1">Settings</span>
              <kbd className={KEY}>G ,</kbd>
            </Link>
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={onHelp} className={MENU_ITEM}>
            <KeyboardIcon size={16} aria-hidden="true" className="text-muted" />
            <span className="flex-1">Keyboard shortcuts</span>
            <kbd className={KEY}>?</kbd>
          </DropdownMenu.Item>
          <DropdownMenu.Item onSelect={onLogout} className={MENU_ITEM}>
            <SignOutIcon size={16} aria-hidden="true" className="text-muted" />
            Sign out
          </DropdownMenu.Item>
        </MenuContent>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  )
}
