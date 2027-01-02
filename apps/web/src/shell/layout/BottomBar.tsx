import { Link } from 'react-router-dom'
import { KIND_ICON, MoreIcon, NewIcon, PLACE_ICON } from '../../platform/ui/icons'
import { LAYER } from '../../platform/ui/layers'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { openCapture } from '../capture/Capture'
import { useRegistry } from '../registry'
import { KIND_TAB } from './places'
import type { Tab } from './trail'
import { useTab } from './useTrail'

/** The phone's More page: everything without a tab of its own. */
export const MORE_PATH = '/more'

/**
 * The phone's tabs, below 1024 where the rail and sidebar are not drawn. The workbench, the desk's
 * starting place, is in More. A thing opened from a tab stays under
 * it, whatever its kind.
 */
export function BottomBar() {
  const registry = useRegistry()
  const today = registry.phoneTab
  const calendar = registry.pinned.find((p) => p.key === 'shell:calendar')
  const kind = registry.kinds.find((k) => k.to === `/${KIND_TAB}`)
  const KindIcon = KIND_TAB === 'tasks' ? KIND_ICON.task : KIND_ICON.person
  const lit = useTab()
  const tab = (of: Tab) => ({
    'aria-current': lit === of ? ('page' as const) : undefined,
    className: `flex min-h-11 min-w-0 flex-col items-center justify-center gap-1 text-meta ${
      lit === of ? 'font-medium text-ink' : 'text-muted'
    }`,
  })

  return (
    <nav
      data-bottom-bar
      aria-label="Main navigation"
      data-foot
      className={`fixed inset-x-0 bottom-0 ${LAYER.bar} grid h-[calc(4rem+env(safe-area-inset-bottom))] grid-cols-5 items-start border-t border-line bg-chrome pt-1.5 pb-[env(safe-area-inset-bottom)] lg:hidden`}
    >
      <Link to={today.to} {...tab('today')}>
        <PLACE_ICON.today size={22} aria-hidden="true" />
        {today.label}
      </Link>
      {calendar && (
        <Link to={calendar.to} {...tab('calendar')}>
          <PLACE_ICON.calendar size={22} aria-hidden="true" />
          {calendar.label}
        </Link>
      )}
      <span className="flex justify-center">
        <button
          type="button"
          onClick={() => openCapture()}
          aria-label="Capture"
          className={BUTTON.tab}
        >
          <NewIcon size={22} aria-hidden="true" />
        </button>
      </span>
      {kind && (
        <Link to={kind.to} {...tab(KIND_TAB)}>
          <KindIcon size={22} aria-hidden="true" />
          {kind.label}
        </Link>
      )}
      <Link to={MORE_PATH} {...tab('more')}>
        <MoreIcon size={22} aria-hidden="true" />
        More
      </Link>
    </nav>
  )
}
