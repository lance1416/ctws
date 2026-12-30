import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { NavLink } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { BlockFailed } from '../../../platform/ui/Block'
import { KIND_ICON, WebAddressIcon } from '../../../platform/ui/icons'
import { OneLine } from '../../../platform/ui/OneLine'
import { SidebarWaiting } from '../../../platform/ui/SidebarWaiting'
import { FILTER_FROM, FilteredEmpty, matches, SidebarFilter } from '../../../shell/layout'
import { readingQuery, readingTotalQuery } from '../api'
import { nameBesideSite, READING_STATUS_LABEL, readingLabel } from '../logic/item'
import { READING_PARTS } from '../logic/listed'

const ROW = ({ isActive }: { isActive: boolean }) =>
  `mx-1.5 flex h-7.5 items-center gap-2 rounded-control px-2 text-ui hover:bg-hover ${
    isActive ? 'bg-select font-medium text-ink' : 'text-ink'
  }`

/** The Reading sidebar's list: every item, in the parts the page has. */
export function ReadingSidebar() {
  const items = useQuery(readingQuery())
  const [typed, setTyped] = useState('')
  const all = items.data ?? []
  const rows = all.filter((i) => matches(readingLabel(i), typed))
  const parts = READING_PARTS.map((status) => ({
    label: READING_STATUS_LABEL[status],
    rows: rows.filter((i) => i.status === status),
  }))
  return (
    <>
      {(all.length > FILTER_FROM || typed) && (
        <SidebarFilter what="reading" value={typed} onChange={setTyped} />
      )}
      <nav
        aria-label="Reading"
        className="flex min-h-0 flex-1 flex-col overflow-y-auto pb-2 *:shrink-0"
      >
        {items.isPending && <SidebarWaiting />}
        {isUnread(items) && <BlockFailed what="reading" onRetry={() => void items.refetch()} />}
        {typed.trim() !== '' && rows.length === 0 && (
          <FilteredEmpty typed={typed} onClear={() => setTyped('')} />
        )}
        {parts.map(
          (part) =>
            part.rows.length > 0 && (
              <section key={part.label} aria-label={part.label}>
                <h3 className="flex items-center px-3.5 pt-2 pb-1 text-meta text-muted">
                  <span className="flex-1">{part.label}</span>
                  <span className="tabular-nums">{part.rows.length}</span>
                </h3>
                <ul className="flex flex-col gap-px">
                  {part.rows.map((i) => {
                    const Icon = i.kind === 'book' ? KIND_ICON.reading : WebAddressIcon
                    return (
                      <li key={i.id} data-reading-row={i.id}>
                        <NavLink to={`/reading/${i.id}`} className={ROW}>
                          <Icon size={14} aria-hidden="true" className="shrink-0 text-reading" />
                          <OneLine className="flex-1">{nameBesideSite(i)}</OneLine>
                        </NavLink>
                      </li>
                    )
                  })}
                </ul>
              </section>
            ),
        )}
      </nav>
    </>
  )
}

/** How many there are, read or not; zero included. */
export function ReadingCount() {
  const total = useQuery(readingTotalQuery()).data
  if (total === undefined) return null
  return <span data-count>{total.toLocaleString('en-US')}</span>
}
