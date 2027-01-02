import { Link } from 'react-router-dom'
import { KEY, ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { PLACE_ICON } from '../../platform/ui/icons'
import { ThemeSwitch } from '../../platform/ui/ThemeSwitch'
import { keyLabel } from '../../platform/keyboard/keys'
import { useSetTheme } from '../auth/useMe'
import { useHasSwitch, useSpaceBar, WorkspaceSwitch } from '../teams/WorkspaceSwitch'
import { Capture } from '../capture'
import { useSearchWords } from '../search/where'
import { Breadcrumbs } from './Breadcrumbs'
import { OfflinePill } from './Online'
import { UserMenu } from './UserMenu'
import { WriteFailure } from './WriteFailure'

/**
 * The top bar on every page. Not on the phone, whose frame is the tab bar.
 */
export function TopBar({
  onSearch,
  onHelp,
  onLogout,
}: {
  onSearch: () => void
  onHelp: () => void
  onLogout: () => void
}) {
  const setTheme = useSetTheme()
  const bar = useSpaceBar()
  const searchWords = useSearchWords()
  const hasSwitch = useHasSwitch()
  return (
    // Three columns, the outer two equal: the search and capture stay centred whatever appears at
    // either end (the Offline pill, a long breadcrumb). With the switch the left needs more: under
    // the widest screens the two are smaller, and on the narrowest not in the middle either.
    <header
      className={`grid h-12 shrink-0 grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-3 pr-3 pl-2.5 ${hasSwitch ? 'max-xl:grid-cols-[minmax(0,1fr)_auto_auto]' : ''} ${bar}`}
    >
      <div className="flex min-w-0 items-center gap-3">
        <Link
          to="/"
          aria-label="Workbench"
          className="inline-grid size-7.5 shrink-0 place-items-center rounded-control bg-ink text-meta font-medium text-on-ink"
        >
          CT
        </Link>
        <WorkspaceSwitch />
        <Breadcrumbs />
      </div>
      <div className="flex items-center gap-3">
        <button
          type="button"
          onClick={onSearch}
          className={`flex h-7.5 w-90 shrink items-center gap-2 rounded-control border border-line-strong bg-panel px-2.5 text-ui text-muted hover:bg-hover ${hasSwitch ? 'max-[1440px]:w-60' : ''}`}
        >
          <PLACE_ICON.search size={16} aria-hidden="true" />
          <span className="min-w-0 flex-1 truncate text-left">{searchWords.title}</span>
          <kbd className={KEY}>{keyLabel('Ctrl K')}</kbd>
        </button>
        <div className={hasSwitch ? 'flex max-[1440px]:w-32' : 'contents'}>
          <Capture />
        </div>
      </div>
      <div className="flex items-center justify-end gap-3">
        <button
          type="button"
          onClick={onHelp}
          aria-label="Shortcuts"
          title="Shortcuts  ?"
          className={ICON_BUTTON}
        >
          <PLACE_ICON.keys size={16} aria-hidden="true" />
        </button>
        <ThemeSwitch onPick={(theme) => setTheme(theme)} />
        {/* Next to the account, so the middle of the bar never moves. */}
        <OfflinePill />
        <span className="relative">
          <UserMenu onHelp={onHelp} onLogout={onLogout} />
          {/* Any write that fails unsaid, signing out among them, is said here. */}
          <WriteFailure />
        </span>
      </div>
    </header>
  )
}
