import { NavLink } from 'react-router-dom'
import { SETTINGS_ICON } from '../../platform/ui/icons'
import { useMe } from '../auth'
import { SidebarHead } from '../layout/Sidebar'
import { sectionsOf, settingsPath } from './paths'

/** The sections, beside the one open. */
export function SettingsSidebar() {
  const me = useMe().data
  return (
    <aside
      aria-label="Settings"
      className="flex w-sidebar shrink-0 flex-col border-r border-line bg-chrome"
    >
      <SidebarHead label="Settings" />
      <nav aria-label="Settings sections">
        <ul className="flex flex-col gap-px">
          {sectionsOf(me).map((s) => {
            const Icon = SETTINGS_ICON[s.id]
            return (
              <li key={s.id}>
                <NavLink
                  to={settingsPath(s.id)}
                  className={({ isActive }) =>
                    `mx-1.5 flex h-7.5 items-center gap-2 rounded-control px-2 text-ui text-ink hover:bg-hover ${
                      isActive ? 'bg-select font-medium' : ''
                    }`
                  }
                >
                  <Icon size={16} aria-hidden="true" className="shrink-0 text-muted" />
                  {s.label}
                </NavLink>
              </li>
            )
          })}
        </ul>
      </nav>
    </aside>
  )
}
