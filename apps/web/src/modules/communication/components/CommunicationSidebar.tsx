import type { ThreadRow } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { NavLink, useMatch } from 'react-router-dom'
import { useDelayed } from '../../../platform/time/useDelayed'
import { useAccountToday } from '../../../shell/auth'
import { threadsQuery } from '../api'
import { useFilters } from '../hooks/useFilters'
import { activeCount } from '../logic/filters'
import { followUpLine } from '../logic/followUp'
import { titleOf } from '../logic/threads'
import { MoreParties, nameRoom, PartyMark, partyName, WayMark } from './Parties'
import { useLastDay } from './ThreadTable'

const ROW = ({ isActive }: { isActive: boolean }) =>
  `mx-1.5 flex min-h-12.5 items-start gap-2.5 rounded-control px-2 py-1.5 hover:bg-hover ${
    isActive ? 'bg-select' : ''
  }`

/** The Recent half lists this many. */
const RECENT = 10

/**
 * The Communication sidebar: the threads that wait for a reply, the soonest follow-up first, then
 * the newest threads; each says who it is with under its title. The overview's filters filter it
 * too.
 */
export function CommunicationSidebar() {
  const { filters, query } = useFilters()
  const awaiting = useQuery(threadsQuery({ ...query, awaiting: 'true' }, true))
  const recent = useQuery(threadsQuery(query, false, RECENT))
  const waits = awaiting.data?.threads ?? []
  const rows = recent.data?.threads ?? []
  const none = recent.isSuccess && rows.length === 0
  return (
    <nav
      aria-label="Communication"
      className="relative flex min-h-0 flex-1 flex-col overflow-y-auto pb-2 *:shrink-0"
    >
      {(awaiting.isPending || waits.length > 0) && (
        <section aria-label="Awaiting reply">
          <h3 className="flex items-center px-3.5 pt-1 pb-1 text-overline text-muted uppercase">
            <span className="flex-1">Awaiting reply</span>
            <span className="tabular-nums">{awaiting.isSuccess ? waits.length : ''}</span>
          </h3>
          {awaiting.isPending ? (
            <Loading />
          ) : (
            <ul className="flex flex-col gap-px">
              {waits.map((t) => (
                <SideRow key={t.id} row={t} waits />
              ))}
            </ul>
          )}
        </section>
      )}
      {none && activeCount(filters) > 0 && (
        <p className="px-3.5 pt-1 text-meta text-muted">No threads match.</p>
      )}
      {rows.length > 0 && (
        <section aria-label="Recent" className="mt-2">
          <h3 className="px-3.5 pt-1 pb-1 text-overline text-muted uppercase">Recent</h3>
          <ul className="flex flex-col gap-px">
            {rows.map((t) => (
              <SideRow key={t.id} row={t} />
            ))}
          </ul>
        </section>
      )}
    </nav>
  )
}

/**
 * A thread: who with, the title and the last day; then the party, and how its follow-up stands
 * or that it is your turn, or else which way the last message went. The party
 * gives way to them all.
 */
function SideRow({ row, waits = false }: { row: ThreadRow; waits?: boolean }) {
  const today = useAccountToday()
  const last = useLastDay()
  const open = useMatch(`/communication/threads/${row.id}`)
  const party = row.otherParty.party
  const title = titleOf(row, party && partyName(party))
  const mine = !waits && row.yourTurn
  const on = row.awaiting?.followUpOn ?? null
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
              className={`flex items-baseline ${mine || waits ? 'gap-2' : 'gap-1'} ${waits ? 'min-w-min flex-1' : 'min-w-0'}`}
            >
              <span
                style={waits ? nameRoom(partyName(party)) : undefined}
                className={`truncate text-meta text-muted ${waits ? 'w-0 max-w-max grow' : ''}`}
              >
                {partyName(party)}
              </span>
              <MoreParties more={row.otherParty.more} moreCc={row.otherParty.moreCc} />
            </span>
            {waits ? (
              on && (
                <span
                  className={`ml-auto shrink-0 text-meta whitespace-nowrap ${on < today ? 'text-stop-t' : 'text-muted'}`}
                >
                  {followUpLine(on, today)}
                </span>
              )
            ) : mine ? (
              <span className="ml-auto shrink-0 text-meta font-medium whitespace-nowrap text-ink">
                Your turn
              </span>
            ) : (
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
