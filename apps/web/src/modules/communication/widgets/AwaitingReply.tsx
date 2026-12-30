import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { DUE_CHIP, dueTone } from '../../../platform/time/dueTone'
import { AllOfThem } from '../../../platform/ui/AllOfThem'
import { Block, BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { useAccountToday } from '../../../shell/auth'
import { useRowsThatFit } from '../../../shell/workbench'
import { OrganisationMark } from '../../organisations'
import { awaitingQuery } from '../api'
import { titleOf } from '../logic/threads'
import { COMMUNICATION_ID } from '../logic/id'
import { PartyMark, partyName } from '../components/Parties'

/** A row: two lines and its gap. */
const ROW_PX = 48

/**
 * Awaiting reply on the workbench: every thread that waits, as Communication counts them, those
 * whose follow-up day has come first; each with who it is with, what it was about and how
 * long it has waited, in the colour of its follow-up day. As many as the place holds, and "All N" is Communication with that filter.
 */
export function AwaitingReply() {
  const awaiting = useQuery(awaitingQuery())
  const today = useAccountToday()
  const isDue = (m: { followUpOn: string | null }) => m.followUpOn !== null && m.followUpOn <= today
  // The longest wait first in each half: it is the one to chase.
  const rows = [...(awaiting.data ?? [])].sort(
    (a, b) => Number(isDue(b)) - Number(isDue(a)) || b.waitingDays - a.waitingDays,
  )
  const [list, fits] = useRowsThatFit(ROW_PX, 5, 0, true)
  return (
    <Block
      kind="communication"
      title="Awaiting reply"
      count={rows.length > 0 ? rows.length : undefined}
      empty={awaiting.data !== undefined && rows.length === 0 ? 'Nobody owes you a reply.' : null}
      actions={
        rows.length > fits && (
          <AllOfThem to={`/${COMMUNICATION_ID}?awaiting=1`} count={rows.length} />
        )
      }
      keepsSize
    >
      {isUnread(awaiting) ? (
        <BlockFailed what="messages" onRetry={() => void awaiting.refetch()} />
      ) : awaiting.data === undefined ? (
        <SkeletonRows rows={2} />
      ) : (
        <>
          <ul ref={list} className="flex min-h-0 flex-1 flex-col p-1.5">
            {rows.slice(0, fits).map((m) => {
              const who = m.otherParty.party
              return (
                <li key={m.id}>
                  <Link
                    to={`/${COMMUNICATION_ID}/${m.id}`}
                    data-awaiting={m.id}
                    className="grid h-12 grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-x-2.5 rounded-control px-3 hover:bg-hover"
                  >
                    {who ? <PartyMark party={who} /> : <OrganisationMark name="?" />}
                    <span className="flex min-w-0 flex-col">
                      <span className="truncate text-ui font-medium text-ink">
                        {titleOf({ title: m.threadTitle, titleChannel: m.channel }, who)}
                      </span>
                      {who && (
                        <span className="truncate text-meta text-muted">{partyName(who)}</span>
                      )}
                    </span>
                    <span
                      className={`inline-flex h-5.5 items-center rounded-control px-2 text-meta font-medium whitespace-nowrap ${
                        DUE_CHIP[m.followUpOn ? dueTone(m.followUpOn, today) : 'quiet']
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
