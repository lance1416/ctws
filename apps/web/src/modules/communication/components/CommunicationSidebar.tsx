import type { ThreadRow } from '@ctws/contracts'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link, NavLink, useMatch, useSearchParams } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { useDelayed } from '../../../platform/time/useDelayed'
import { BlockFailed } from '../../../platform/ui/Block'
import { useAccountToday } from '../../../shell/auth'
import { FILTER_FROM, FilteredEmpty, SidebarFilter } from '../../../shell/layout'
import { threadPagesQuery } from '../api'
import { useFilters } from '../hooks/useFilters'
import { isFiltered } from '../logic/filters'
import { followUpLine } from '../logic/followUp'
import { rowState, titleOf } from '../logic/threads'
import { MoreParties, nameRoom, PartyMark, partyName, WayMark } from './Parties'
import { useLastDay } from './ThreadTable'

const ROW = ({ isActive }: { isActive: boolean }) =>
  `mx-1.5 flex min-h-12.5 items-start gap-2.5 rounded-control px-2 py-1.5 hover:bg-hover ${
    isActive ? 'bg-select' : ''
  }`

/**
 * The Communication sidebar: the threads as the overview has them, its search and filters with
 * them, each with who it is with under its title. With Awaiting reply on, each says its day to
 * follow up. What it has not read yet is behind "All N threads", on the page.
 */
export function CommunicationSidebar() {
  const { filters, text, query } = useFilters()
  const [typed, setTyped] = useState('')
  const own = typed.trim()
  const threads = useInfiniteQuery(threadPagesQuery(own ? { ...query, q: own } : query))
  const [params] = useSearchParams()
  const first = threads.data?.pages[0]
  const rows = threads.data?.pages.flatMap((p) => p.threads) ?? []
  const all = new URLSearchParams(params)
  if (own) all.set('q', own)
  return (
    <>
      {((first?.all ?? 0) > FILTER_FROM || typed) && (
        <SidebarFilter what="threads" value={typed} onChange={setTyped} />
      )}
      <nav
        aria-label="Communication"
        className="relative flex min-h-0 flex-1 flex-col overflow-y-auto pb-2 *:shrink-0"
      >
        {isUnread(threads) && <BlockFailed what="threads" onRetry={() => void threads.refetch()} />}
        {threads.isPending && <Loading />}
        {first && rows.length === 0 && own !== '' && (
          <FilteredEmpty typed={typed} onClear={() => setTyped('')} />
        )}
        {first && rows.length === 0 && own === '' && (isFiltered(filters) || text.text) && (
          <p className="px-3.5 pt-1 text-meta text-muted">No threads match.</p>
        )}
        <ul className="flex flex-col gap-px">
          {rows.map((t) => (
            <SideRow key={t.id} row={t} waits={filters.awaiting === true} />
          ))}
        </ul>
        {threads.hasNextPage && first && (
          <Link
            to={{ pathname: '/communication', search: all.toString() }}
            className="mx-1.5 mt-1 flex h-8 items-center rounded-control px-2 text-ui text-muted hover:bg-hover hover:text-ink"
          >
            All {first.total.toLocaleString('en-US')} threads
          </Link>
        )}
      </nav>
    </>
  )
}

const SAYS = {
  late: 'font-medium text-stop-t',
  mine: 'font-medium text-ink',
  theirs: 'text-muted',
} as const

/**
 * A thread: who with, the title and the last day; then the party, and how it stands, in the list's
 * words: among those that wait, the day to follow up; with nothing to say, which way the last
 * message went. The party gives way to them all.
 */
function SideRow({ row, waits }: { row: ThreadRow; waits: boolean }) {
  const today = useAccountToday()
  const last = useLastDay()
  const open = useMatch(`/communication/threads/${row.id}`)
  const party = row.otherParty.party
  const title = titleOf(row, party)
  const on = row.awaiting?.followUpOn ?? null
  const state = rowState(row, today)
  const says = waits && on ? followUpLine(on, today) : waits ? null : state?.words
  const tone =
    on !== null && on < today ? 'late' : waits || state?.kind === 'awaiting' ? 'theirs' : 'mine'
  // Mine and late: its day alone, so the name beside it can be read.
  const short = !waits && state?.kind === 'late' && row.awaiting?.turn === 'me'
  return (
    <li data-thread-row={row.id}>
      <NavLink
        to={`/communication/threads/${row.id}`}
        state={{ title }}
        className={() => ROW({ isActive: open !== null })}
      >
        {party ? <PartyMark party={party} /> : <span className="size-6 shrink-0" />}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-baseline gap-2">
            <span className="flex-1 truncate text-ui text-ink">{title}</span>
            <span className="shrink-0 font-mono text-meta text-muted tabular-nums">
              {last(row.lastAt)}
            </span>
          </span>
          {/* The day goes under a name it leaves no room for: one of a year gone by is long. */}
          <span className={`flex items-center gap-x-2 ${waits ? 'flex-wrap' : ''}`}>
            <span
              className={`flex items-baseline ${says || waits ? 'gap-2' : 'gap-1'} ${waits ? 'min-w-min flex-1' : 'min-w-0'}`}
            >
              <span
                style={waits ? nameRoom(partyName(party)) : undefined}
                className={`truncate text-meta text-muted ${waits ? 'w-0 max-w-max grow' : ''}`}
              >
                {partyName(party)}
              </span>
              <MoreParties more={row.otherParty.more} moreCc={row.otherParty.moreCc} />
            </span>
            {says ? (
              <span
                title={short ? says : undefined}
                className={`ml-auto shrink-0 text-meta whitespace-nowrap ${SAYS[tone]}`}
              >
                {short ? (
                  <>
                    <span aria-hidden="true">Was due {state.day}</span>
                    <span className="sr-only">{says}</span>
                  </>
                ) : (
                  says
                )}
              </span>
            ) : waits ? null : (
              <span className="ml-auto flex">
                <WayMark direction={row.direction} tinted />
              </span>
            )}
          </span>
        </span>
      </NavLink>
    </li>
  )
}

function Loading() {
  const shown = useDelayed()
  if (!shown) return <div className="h-25" />
  return (
    <div aria-busy="true" className="flex flex-col gap-3.5 px-3.5 py-2">
      {[0, 1].map((i) => (
        <div key={i} className="flex items-center gap-2.5">
          <span className="size-6 shrink-0 rounded-full bg-line" />
          <span className="flex flex-1 flex-col gap-1.5">
            <span className="h-2.5 rounded-small bg-line" style={{ width: `${80 - i * 10}%` }} />
            <span className="h-2 w-1/2 rounded-small bg-line opacity-60" />
          </span>
        </div>
      ))}
    </div>
  )
}
