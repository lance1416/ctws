import { useState } from 'react'
import { useShortcutsEnabled } from '../../platform/keyboard/enabled'
import { keyLabel } from '../../platform/keyboard/keys'
import { PLACE_ICON } from '../../platform/ui/icons'
import { Segmented } from '../../platform/ui/Segmented'
import { useSetSingleKeys } from '../auth/useMe'
import { KeyColumns, spans, useKeyGroups } from '../shortcuts/ShortcutHelp'
import { SettingRow, SettingsBlock, SettingsPage, useSaved } from './parts'

const ON_OFF = [
  { id: 'on', label: 'On' },
  { id: 'off', label: 'Off' },
] as const

/** "C, L and B": a list as it is said. */
function listed(items: readonly string[]) {
  return items.length < 2
    ? items.join('')
    : `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`
}

/** The switch for keys pressed on their own, and every key, as the ? list has them. */
export function ShortcutsSection() {
  const enabled = useShortcutsEnabled()
  const setSingleKeys = useSetSingleKeys()
  const [saved, markSaved] = useSaved()
  const [filter, setFilter] = useState('')
  const { shown, placed, singles } = useKeyGroups(filter)
  // The overlay's three columns, as two: each group whole, the second starting where half the
  // rows have been placed.
  const groups = placed.flat()
  const rows = groups.reduce((n, g) => n + g.rows.length + 2, 0)
  let seen = 0
  const split = groups.findIndex((g) => (seen += g.rows.length + 2) > rows / 2) + 1
  const columns = [groups.slice(0, split), groups.slice(split)]
  return (
    <SettingsPage
      title="Shortcuts"
      about="The same list ? opens, and the switch for keys pressed on their own."
    >
      <SettingsBlock icon={PLACE_ICON.keys} title="Single-key shortcuts">
        <SettingRow
          name="Single keys"
          hint={`${listed(spans(singles).map((k) => k.toUpperCase()))}. ${keyLabel('Keys with Ctrl or Alt')}, arrows, Enter and Esc always work.`}
        >
          <div className="flex items-center gap-3">
            <Segmented
              label="Single-key shortcuts"
              picks
              segments={ON_OFF}
              current={enabled ? 'on' : 'off'}
              onPick={(id) => setSingleKeys(id === 'on', markSaved)}
            />
            {saved}
          </div>
        </SettingRow>
      </SettingsBlock>
      <SettingsBlock
        icon={PLACE_ICON.search}
        title="All shortcuts"
        actions={
          <input
            type="search"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
            placeholder="Filter keys"
            aria-label="Filter keys"
            className="h-7.5 w-53 max-lg:h-11 rounded-control border border-line-strong bg-panel px-2.5 text-ui text-ink placeholder:text-muted max-lg:w-full"
          />
        }
      >
        {shown.length === 0 ? (
          <p className="px-4 py-4 text-ui text-muted">No keys match “{filter.trim()}”.</p>
        ) : (
          <KeyColumns
            placed={columns}
            overline
            className="grid-cols-2 px-4 pt-2 pb-0 max-lg:grid-cols-1"
          />
        )}
      </SettingsBlock>
    </SettingsPage>
  )
}
