import { clockTime } from '@ctws/core/clock'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { useVimKeys } from '../../platform/editor/vim'
import { isOtherAccount, problemText } from '../../platform/http/api'
import { useNow } from '../../platform/time/useNow'
import { BottomSheet } from '../../platform/ui/BottomSheet'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { boxed } from '../../platform/ui/formStyles'
import {
  AlertIcon,
  DoneIcon,
  EditIcon,
  ExpandIcon,
  ForwardIcon,
  LightIcon,
  PlaceIcon,
  WrapUpIcon,
} from '../../platform/ui/icons'
import { MenuContent } from '../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../platform/ui/menuSurface'
import { usePhone } from '../../platform/ui/phone'
import { Segmented } from '../../platform/ui/Segmented'
import { onSchemeChange, readTheme, type Theme } from '../../platform/ui/theme'
import { ZoneBox, zoneFrom } from '../../platform/ui/ZoneBox'
import {
  keepAnswer,
  meKey,
  saveChoice,
  useMe,
  useNoteChoice,
  useSetTheme,
  useSetVimKeys,
  useWrapUpAt,
} from '../auth/useMe'
import { Rows, SettingRow, SettingsBlock, SettingsPage, useSaved } from './parts'

const THEMES = [
  { id: 'light', label: 'Light' },
  { id: 'dark', label: 'Dark' },
  { id: 'system', label: 'System' },
] as const

const OFF_ON = [
  { id: 'off', label: 'Off' },
  { id: 'on', label: 'On' },
] as const

const FULL_READABLE = [
  { id: 'full', label: 'Full' },
  { id: 'readable', label: 'Readable' },
] as const

/** The zone every day is counted in, the theme, and how notes are edited: each saves itself. */
export function Preferences() {
  const me = useMe().data
  if (!me) return null
  return (
    <SettingsPage title="Preferences" about="Changes here save as you make them.">
      <SettingsBlock icon={PlaceIcon} title="Time and place" foot={<ZoneNow zone={me.timezone} />}>
        <TimeZoneRow zone={me.timezone} />
      </SettingsBlock>
      <SettingsBlock icon={LightIcon} title="Appearance">
        <ThemeRow />
      </SettingsBlock>
      <SettingsBlock icon={EditIcon} title="Editing">
        <Rows>
          <VimKeysRow />
          <LineLengthRow />
        </Rows>
      </SettingsBlock>
      <SettingsBlock icon={WrapUpIcon} title="Wrap-up">
        <RemindMeRow />
      </SettingsBlock>
    </SettingsPage>
  )
}

/** The time now in the account's zone. */
function ZoneNow({ zone }: { zone: string }) {
  const now = useNow()
  return (
    <>
      <span className="font-mono tabular-nums">{clockTime(now, zone)}</span> now.
    </>
  )
}

/**
 * The account's zone, picked from a box that finds it as you type; Esc keeps it. On a phone the
 * row shows the zone and opens the box on a page of its own.
 */
function TimeZoneRow({ zone }: { zone: string }) {
  const qc = useQueryClient()
  const phone = usePhone()
  const [saved, markSaved] = useSaved()
  const [changing, setChanging] = useState(false)
  const [typed, setTyped] = useState('')
  const save = useMutation({
    mutationFn: (timezone: string) => saveChoice({ timezone }),
    // It reads what it changed again itself.
    meta: { refresh: false, ownsError: true },
    onSuccess: async (me) => {
      keepAnswer(qc, me)
      markSaved()
      // Every day the app shows is counted in it: read them all again.
      await qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== meKey[0] })
    },
  })
  const pick = (next: string | null) => {
    setChanging(false)
    if (next && next !== zone) save.mutate(next)
  }
  const problem = isOtherAccount(save.error)
    ? problemText(save.error)
    : save.isError
      ? `Couldn’t change it. It is still ${zone}.`
      : null
  const box = (
    <ZoneBox
      zone={zone}
      placeholder={zone}
      typed={typed}
      onType={setTyped}
      onZone={pick}
      onLeave={() => pick(zoneFrom(typed) ?? null)}
      onCancel={() => setChanging(false)}
    />
  )
  const change = () => {
    setTyped('')
    setChanging(true)
  }
  if (phone)
    return (
      <>
        <button
          type="button"
          onClick={change}
          className="flex min-h-12 w-full items-center gap-3 px-3.5 py-2.5 text-left text-row text-ink hover:bg-hover"
        >
          <span className="shrink-0">Time zone</span>
          <span className="ml-auto">{saved}</span>
          <span className="min-w-0 truncate text-muted">{zone}</span>
          <ForwardIcon size={16} aria-hidden="true" className="-ml-1.5 shrink-0 text-muted" />
        </button>
        {problem && <PhoneProblem>{problem}</PhoneProblem>}
        {changing && (
          <BottomSheet title="Time zone" full onClose={() => setChanging(false)}>
            <div className="px-4 pt-1 pb-4">{box}</div>
          </BottomSheet>
        )}
      </>
    )
  return (
    <SettingRow
      name="Time zone"
      htmlFor="time-zone"
      problem={problem}
      hint={
        <>
          <ZoneNow zone={zone} /> Today, this week and every date are counted here.
        </>
      }
    >
      <div className="flex items-center gap-3">
        <div className="w-full max-w-66">
          {changing ? (
            box
          ) : (
            <button
              id="time-zone"
              type="button"
              aria-haspopup="listbox"
              onClick={change}
              className={`${boxed} flex w-full items-center gap-2 text-left`}
            >
              <span className="min-w-0 flex-1 truncate">{zone}</span>
              <ExpandIcon size={14} aria-hidden="true" className="shrink-0 text-muted" />
            </button>
          )}
        </div>
        {saved}
      </div>
    </SettingRow>
  )
}

/** Light, dark or the system's, kept with the account; the top bar's switch is the same one. */
function ThemeRow() {
  const theme = useSyncExternalStore(onSchemeChange, readTheme)
  const setTheme = useSetTheme()
  const [saved, markSaved] = useSaved()
  return (
    <SettingRow
      name="Theme"
      stack
      deskHint
      hint="Kept with your account, so every browser you sign in on uses it. System follows each device."
    >
      <div className="flex items-center gap-3">
        <Segmented
          label="Theme"
          picks
          segments={THEMES}
          current={theme}
          onPick={(id) => setTheme(id as Theme, markSaved)}
        />
        {saved}
      </div>
    </SettingRow>
  )
}

/** Vim's keys in every editor but the phone's. */
function VimKeysRow() {
  const on = useVimKeys()
  const set = useSetVimKeys()
  const [saved, markSaved] = useSaved()
  return (
    <SettingRow
      name="Vim keys"
      deskHint
      hint={on ? 'Esc goes back to Normal first; press it again to close what is open.' : null}
    >
      <div className="flex items-center gap-3">
        <Segmented
          label="Vim keys"
          picks
          segments={OFF_ON}
          current={on ? 'on' : 'off'}
          onPick={(id) => set(id === 'on', markSaved)}
        />
        {saved}
      </div>
    </SettingRow>
  )
}

/** How long a note's lines run on a whole page: the main area's width, or a readable length. */
function LineLengthRow() {
  const [readable, setReadable] = useNoteChoice('readableLines')
  const [saved, markSaved] = useSaved()
  return (
    <SettingRow
      name="Line length"
      deskHint
      hint="Readable keeps a note’s text to a comfortable width, centred."
    >
      <div className="flex items-center gap-3">
        <Segmented
          label="Line length"
          picks
          segments={FULL_READABLE}
          current={readable ? 'readable' : 'full'}
          onPick={(id) => setReadable(id === 'readable', markSaved)}
        />
        {saved}
      </div>
    </SettingRow>
  )
}

/** The time it is turned on at: none is kept while it is off. */
const WRAP_UP_AT = '18:00'
/** Every half hour of the day. */
const HALF_HOURS = Array.from(
  { length: 48 },
  (_, i) => `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 ? '30' : '00'}`,
)

/** When Today starts to offer the wrap-up, or that it never does. */
function RemindMeRow() {
  const [at, setAt] = useWrapUpAt()
  const [saved, markSaved] = useSaved()
  return (
    <SettingRow name="Remind me at" deskHint hint="A line on Today after this time.">
      <div className="flex items-center gap-2.5">
        {at !== null && (
          <DropdownMenu.Root modal={false}>
            <DropdownMenu.Trigger
              aria-label={`Remind me at ${at}`}
              className={`${BUTTON.secondary} font-normal tabular-nums`}
            >
              {at}
              <ExpandIcon size={14} aria-hidden="true" className="text-muted" />
            </DropdownMenu.Trigger>
            <DropdownMenu.Portal>
              <MenuContent align="start" sideOffset={4} className={MENU_SURFACE}>
                <DropdownMenu.RadioGroup
                  value={at}
                  onValueChange={(next) => setAt(next, markSaved)}
                >
                  {(HALF_HOURS.includes(at) ? HALF_HOURS : [...HALF_HOURS, at].sort()).map((t) => (
                    <DropdownMenu.RadioItem
                      key={t}
                      value={t}
                      className={`${MENU_ITEM} justify-between tabular-nums`}
                      // The menu opens at the time there is, not at midnight.
                      ref={(el) => {
                        if (el && t === at) el.scrollIntoView({ block: 'center' })
                      }}
                    >
                      {t}
                      <DropdownMenu.ItemIndicator>
                        <DoneIcon size={14} aria-hidden="true" />
                      </DropdownMenu.ItemIndicator>
                    </DropdownMenu.RadioItem>
                  ))}
                </DropdownMenu.RadioGroup>
              </MenuContent>
            </DropdownMenu.Portal>
          </DropdownMenu.Root>
        )}
        <Segmented
          label="Remind me"
          picks
          segments={OFF_ON}
          current={at === null ? 'off' : 'on'}
          onPick={(id) => setAt(id === 'on' ? (at ?? WRAP_UP_AT) : null, markSaved)}
        />
        {saved}
      </div>
    </SettingRow>
  )
}

/** What went wrong with a phone row, under it. */
function PhoneProblem({ children }: { children: ReactNode }) {
  return (
    <p className="flex items-center gap-1.5 border-t border-line px-3.5 py-2 text-meta text-stop-t">
      <AlertIcon size={12} aria-hidden="true" className="shrink-0" />
      {children}
    </p>
  )
}
