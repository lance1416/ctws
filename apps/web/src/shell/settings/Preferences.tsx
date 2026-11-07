import { clockTime } from '@ctws/core/clock'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState, useSyncExternalStore } from 'react'
import { useVimKeys } from '../../platform/editor/vim'
import { useNow } from '../../platform/time/useNow'
import { boxed } from '../../platform/ui/formStyles'
import { EditIcon, ExpandIcon, LightIcon, PlaceIcon } from '../../platform/ui/icons'
import { Segmented } from '../../platform/ui/Segmented'
import { onSchemeChange, readTheme, type Theme } from '../../platform/ui/theme'
import { ZoneBox, zoneFrom } from '../../platform/ui/ZoneBox'
import { setTimeZone } from '../account/api'
import { meKey, useMe, useNoteChoice, useSetTheme, useSetVimKeys } from '../auth/useMe'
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
      <SettingsBlock icon={PlaceIcon} title="Time and place">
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
    </SettingsPage>
  )
}

/** The account's zone, picked from a box that finds it as you type; Esc keeps it. */
function TimeZoneRow({ zone }: { zone: string }) {
  const qc = useQueryClient()
  const now = useNow()
  const [saved, markSaved] = useSaved()
  const [changing, setChanging] = useState(false)
  const [typed, setTyped] = useState('')
  const save = useMutation({
    mutationFn: setTimeZone,
    // It reads what it changed again itself.
    meta: { refresh: false, ownsError: true },
    onSuccess: async (me) => {
      qc.setQueryData(meKey, me)
      markSaved()
      // Every day the app shows is counted in it: read them all again.
      await qc.invalidateQueries({ predicate: (q) => q.queryKey[0] !== meKey[0] })
    },
  })
  const pick = (next: string | null) => {
    setChanging(false)
    if (next && next !== zone) save.mutate(next)
  }
  return (
    <SettingRow
      name="Time zone"
      htmlFor="time-zone"
      problem={save.isError ? `Couldn’t change it. It is still ${zone}.` : null}
      hint={
        <>
          <span className="font-mono tabular-nums">{clockTime(now, zone)}</span> now. Today, this
          week and every date are counted here.
        </>
      }
    >
      <div className="flex items-center gap-3">
        <div className="w-full max-w-66 max-lg:w-auto max-lg:max-w-52">
          {changing ? (
            <ZoneBox
              zone={zone}
              placeholder={zone}
              typed={typed}
              onType={setTyped}
              onZone={pick}
              onLeave={() => pick(zoneFrom(typed) ?? null)}
              onCancel={() => setChanging(false)}
            />
          ) : (
            <button
              id="time-zone"
              type="button"
              aria-haspopup="listbox"
              onClick={() => {
                setTyped('')
                setChanging(true)
              }}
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
