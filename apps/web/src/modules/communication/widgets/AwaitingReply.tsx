import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Block, BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { GoOnIcon } from '../../../platform/ui/icons'
import { useAccountToday } from '../../../shell/auth'
import { useRowsThatFit } from '../../../shell/workbench'
import { OrganisationMark } from '../../organisations'
import { awaitingQuery } from '../api'
import { COMMUNICATION_ID } from '../logic/id'
import { PartyMark } from '../components/Parties'

/** A row: two lines and its gap. */
const ROW_PX = 48

/**
 * Awaiting reply on the workbench: every thread that waits, as Communication counts them, those
 * whose follow-up day has come first, in amber; each with who it is with, what it was about and how
 * long it has waited. As many as the place holds, and "All N" is Communication with that filter.
 */
export function AwaitingReply() {
  const awaiting = useQuery(awaitingQuery())
  const today = useAccountToday()
  const isDue = (m: { followUpOn: string | null }) => m.followUpOn !== null && m.followUpOn <= today
  // The longest wait first in each half: it is the one to chase.
  const rows = [...(awaiting.data ?? [])].sort(
    (a, b) => Number(isDue(b)) - Number(isDue(a)) || b.waitingDays - a.waitingDays,
  )
  const [list, fits] = useRowsThatFit(ROW_PX, 5)
  return (
    <Block
      kind="communication"
      title="Awaiting reply"
      count={rows.length > 0 ? rows.length : undefined}
      empty={awaiting.isSuccess && rows.length === 0 ? 'Nobody to follow up with.' : null}
      actions={
        rows.length > fits && (
          <Link
            to={`/${COMMUNICATION_ID}?awaiting=1`}
            className="mr-1.5 inline-flex items-center gap-1 text-meta text-muted hover:text-ink max-lg:tap"
          >
            All {rows.length}
            <GoOnIcon size={12} aria-hidden="true" />
          </Link>
        )
      }
      keepsSize
    >
      {awaiting.isError ? (
        <BlockFailed what="messages" onRetry={() => void awaiting.refetch()} />
      ) : !awaiting.isSuccess ? (
        <SkeletonRows rows={2} />
      ) : (
        <>
          <ul ref={list} className="flex min-h-0 flex-1 flex-col p-1.5">
            {rows.slice(0, fits).map((m) => {
              const person = m.parties.find((p) => p.type === 'person')
              const org = m.parties.find((p) => p.type === 'organisation')
              const who = person ?? org
              return (
                <li key={m.id}>
                  <Link
                    to={`/${COMMUNICATION_ID}/${m.id}`}
                    data-awaiting={m.id}
                    className="grid h-12 grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-control px-3 hover:bg-hover"
                  >
                    {person ? (
                      <PartyMark party={person} />
                    ) : (
                      <OrganisationMark name={org?.name ?? '?'} />
                    )}
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-ui font-medium text-ink">
                        {m.subject ?? 'No subject'}
                      </span>
                      {who && <span className="truncate text-meta text-muted">{who.name}</span>}
                    </span>
                    <span
                      className={`inline-flex h-5.5 items-center rounded-control px-2 text-meta font-medium whitespace-nowrap ${
                        isDue(m) ? 'bg-warn-bg text-warn-t' : 'bg-hover text-muted'
                      }`}
                    >
                      {m.waitingDays === 1 ? '1 day' : `${m.waitingDays} days`}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
        </>
      )}
    </Block>
  )
}
