import { type ComponentType, useEffect } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { pathNow, space } from '../../platform/http/space'
import { ForwardIcon, SETTINGS_ICON } from '../../platform/ui/icons'
import { usePhone } from '../../platform/ui/phone'
import { useMe } from '../auth'
import { MORE_PATH } from '../layout/BottomBar'
import { PhoneBackTo } from '../layout/PhoneBackTo'
import { AccountSection } from './AccountSection'
import { DataSection } from './DataSection'
import { RecentlyDeleted } from '../deletions/RecentlyDeleted'
import { TeamPage, Teams } from '../teams'
import { Preferences } from './Preferences'
import {
  isPrivateSection,
  sectionLink,
  sectionsOf,
  SETTINGS_PATH,
  settingsPath,
  type SectionId,
} from './paths'
import { Profile } from './Profile'
import { ShortcutsSection } from './ShortcutsSection'
import { SignInsSection } from './SignInsSection'

const PAGE: Record<SectionId, ComponentType> = {
  profile: Profile,
  account: AccountSection,
  teams: Teams,
  'sign-ins': SignInsSection,
  preferences: Preferences,
  shortcuts: ShortcutsSection,
  data: DataSection,
  deleted: RecentlyDeleted,
}

/**
 * One section of the settings. On a phone, /settings itself is the list of sections and each
 * section says the way back to it; on a wider screen the list is the sidebar, so /settings opens
 * Profile. A team has a page of its own under Teams.
 */
export function Settings() {
  const { section, team } = useParams()
  const phone = usePhone()
  const me = useMe().data
  if (!section && !team && phone) return <PhoneSections />
  const shown = sectionsOf(me).find((s) => s.id === (team ? 'teams' : section))
  if (!shown) return <Navigate to={settingsPath('profile')} replace />
  if (isPrivateSection(shown.id) && space.team) return <ToPrivatePage />
  if (team) return <TeamPage key={team} id={team} />
  const Page = PAGE[shown.id]
  return (
    <>
      {phone && <PhoneBackTo to={SETTINGS_PATH} label="Settings" />}
      <Page />
    </>
  )
}

/** Loads the same page at the private address. */
function ToPrivatePage() {
  useEffect(() => window.location.replace(pathNow()), [])
  return null
}

/** The phone's list of sections, under the way back to More. */
function PhoneSections() {
  const me = useMe().data
  return (
    <div className="flex flex-col gap-3">
      <PhoneBackTo to={MORE_PATH} label="More" />
      <h1 className="text-title text-ink">Settings</h1>
      <nav aria-label="Settings sections">
        <ul className="overflow-hidden rounded-phone border border-line bg-panel [&>li:last-child>a]:border-b-0">
          {sectionsOf(me).map((s) => {
            const Icon = SETTINGS_ICON[s.id]
            return (
              <li key={s.id}>
                <Link
                  to={sectionLink(s.id)}
                  className="flex min-h-12 items-center gap-3 border-b border-line px-3.5 text-row text-ink hover:bg-hover"
                >
                  <Icon size={16} aria-hidden="true" className="shrink-0 text-muted" />
                  <span className="min-w-0 flex-1 truncate">{s.label}</span>
                  <ForwardIcon size={16} aria-hidden="true" className="text-muted" />
                </Link>
              </li>
            )
          })}
        </ul>
      </nav>
    </div>
  )
}
