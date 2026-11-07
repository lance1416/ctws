import type { ComponentType } from 'react'
import { Link, Navigate, useParams } from 'react-router-dom'
import { BackIcon, ForwardIcon, SETTINGS_ICON } from '../../platform/ui/icons'
import { usePhone } from '../../platform/ui/phone'
import { MORE_PATH } from '../layout/BottomBar'
import { AccountSection } from './AccountSection'
import { DataSection } from './DataSection'
import { Preferences } from './Preferences'
import { SECTIONS, SETTINGS_PATH, settingsPath, type SectionId } from './paths'
import { Profile } from './Profile'
import { ShortcutsSection } from './ShortcutsSection'

const PAGE: Record<SectionId, ComponentType> = {
  profile: Profile,
  account: AccountSection,
  preferences: Preferences,
  shortcuts: ShortcutsSection,
  data: DataSection,
}

/**
 * One section of the settings. On a phone, /settings itself is the list of sections and each
 * section says the way back to it; on a wider screen the list is the sidebar, so /settings opens
 * Profile.
 */
export function Settings() {
  const { section } = useParams()
  const phone = usePhone()
  if (!section && phone) return <PhoneSections />
  const shown = SECTIONS.find((s) => s.id === section)
  if (!shown) return <Navigate to={settingsPath('profile')} replace />
  const Page = PAGE[shown.id]
  return (
    <>
      {phone && <PhoneBackTo to={SETTINGS_PATH} label="Settings" />}
      <Page />
    </>
  )
}

function PhoneBackTo({ to, label }: { to: string; label: string }) {
  return (
    <Link
      to={to}
      className="-ml-1 flex min-h-11 items-center gap-1 self-start text-prose text-task-t"
    >
      <BackIcon size={20} aria-hidden="true" />
      {label}
    </Link>
  )
}

/** The phone's list of sections, under the way back to More. */
function PhoneSections() {
  return (
    <div className="flex flex-col gap-3">
      <PhoneBackTo to={MORE_PATH} label="More" />
      <h1 className="text-title text-ink">Settings</h1>
      <nav aria-label="Settings sections">
        <ul className="overflow-hidden rounded-phone border border-line bg-panel [&>li:last-child>a]:border-b-0">
          {SECTIONS.map((s) => {
            const Icon = SETTINGS_ICON[s.id]
            return (
              <li key={s.id}>
                <Link
                  to={settingsPath(s.id)}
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
