import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { Block, BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { AllInInspector } from '../../../shell/inspector'
import { useRowsThatFit } from '../../../shell/workbench'
import { OrganisationMark } from '../../organisations'
import { followUpsQuery } from '../api'
import { COMMUNICATION_ID } from '../logic/id'
import { ALL_ROW, FOLLOW_UP_BADGE, FOLLOW_UPS } from '../components/FollowUpsToday'
import { PartyMark } from '../components/Parties'

/** Waiting this many days or more, the wait is amber. */
const LONG_WAIT = 4
/** A row: two lines and its gap. */
const ROW_PX = 48

/**
 * Follow up on the workbench: the messages whose follow-up day has come, as on Today, the longest
 * wait first, each with who it is with, what it was about and how long it has waited; amber from
 * four days. As many as the place holds, and "All N" opens Today's whole list.
 */
export function FollowUps() {
  const due = useQuery(followUpsQuery())
  // The longest wait first: it is the one to chase.
  const rows = [...(due.data ?? [])].sort((a, b) => b.waitingDays - a.waitingDays)
  const [list, fits] = useRowsThatFit(ROW_PX, 5)
  return (
    <Block
      badge={FOLLOW_UP_BADGE}
      title="Follow up"
      count={rows.length > 0 ? rows.length : undefined}
      empty={due.isSuccess && rows.length === 0 ? 'Nothing to chase today' : null}
      keepsSize
    >
      {due.isError ? (
        <BlockFailed what="follow-ups" onRetry={() => void due.refetch()} />
      ) : !due.isSuccess ? (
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
                    data-follow-up={m.id}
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
                        m.waitingDays >= LONG_WAIT
                          ? 'bg-warn-bg text-warn-t'
                          : 'bg-hover text-muted'
                      }`}
                    >
                      {m.waitingDays === 1 ? '1 day' : `${m.waitingDays} days`}
                    </span>
                  </Link>
                </li>
              )
            })}
          </ul>
          {rows.length > fits && (
            <AllInInspector
              list={FOLLOW_UPS}
              count={rows.length}
              className={`${ALL_ROW} shrink-0`}
            />
          )}
        </>
      )}
    </Block>
  )
}
