import type { ThreadRow } from '@ctws/contracts'
import { Link } from 'react-router-dom'
import { OneLine } from '../../../platform/ui/OneLine'
import { shortDay, ymd } from '../../../platform/time/dates'
import { CHANNEL_ICON } from '../../../platform/ui/icons'
import { usePhone } from '../../../platform/ui/phone'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import type { ListHead } from '../../../shell/lists'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { CHANNEL_NAME } from '../logic/filters'
import { TurnChip, turnState } from '../../../shell/turns'
import { titleOf } from '../logic/threads'
import {
  MoreParties,
  nameRoom,
  PartyMark,
  partyName,
  UnderTitle,
  WayMark,
  WithCell,
} from './Parties'

/** The table goes by its own width. Below 840 the channel and the count go; below 660 Last and State move under the title. */
const WIDE = '@max-[840px]/table:hidden'
const MIDDLE = '@max-[660px]/table:hidden'
const NARROW = '@min-[660px]/table:hidden'

export const threadCols = (withCol: boolean) =>
  withCol
    ? 'grid-cols-[minmax(0,1fr)_minmax(0,1.8fr)] @min-[660px]/table:grid-cols-[minmax(0,1fr)_minmax(0,1.4fr)_6.75rem_12.5rem] @min-[840px]/table:grid-cols-[14.375rem_minmax(0,1fr)_1.75rem_6.75rem_2.75rem_12.5rem]'
    : 'grid-cols-[minmax(0,1fr)] @min-[660px]/table:grid-cols-[minmax(0,1fr)_6.75rem_12.5rem] @min-[840px]/table:grid-cols-[minmax(0,1fr)_1.75rem_6.75rem_2.75rem_12.5rem]'

/** The day of a thread's last message, as a row says it. */
export function useLastDay() {
  const today = useAccountToday()
  const zone = useTimeZone()
  return (at: string) => {
    const day = ymd(new Date(at), zone)
    return day === today ? 'Today' : shortDay(day, today)
  }
}

/** The columns' names; without With when every row would name the same one. */
export const threadHeads = (withCol: boolean): ListHead[] => [
  ...(withCol ? [['With'] as const] : []),
  ['Thread'],
  ['Channel', WIDE, true],
  ['Last', MIDDLE],
  ['Msgs', `text-right ${WIDE}`],
  ['State', MIDDLE],
]

/** The threads as a table's rows; a card each on a phone. */
export function ThreadRows({ rows, withCol }: { rows: readonly ThreadRow[]; withCol: boolean }) {
  const phone = usePhone()
  return rows.map((row) =>
    phone ? (
      <ThreadCard key={row.id} row={row} />
    ) : (
      <ThreadLine key={row.id} row={row} withCol={withCol} />
    ),
  )
}

/** A thread as a row says it. */
function useThread(row: ThreadRow) {
  const party = row.otherParty.party
  return {
    party,
    title: titleOf(row, party),
    state: turnState(row, useAccountToday()),
    last: useLastDay()(row.lastAt),
  }
}

function ThreadLine({ row, withCol }: { row: ThreadRow; withCol: boolean }) {
  const { title, state, last } = useThread(row)
  const project = useEveryProject().data?.find((p) => p.id === row.projectId)
  const Channel = CHANNEL_ICON[row.channel]
  const lastAt = (
    <span className="inline-flex items-center gap-1.5">
      {/* Met in person, the channel's column has the cup already; its room stays, so the days line up. */}
      <span
        className={`inline-flex ${row.channel === 'in_person' ? '@min-[840px]/table:invisible' : ''}`}
      >
        <WayMark channel={row.channel} direction={row.direction} />
      </span>
      <span className="font-mono text-meta whitespace-nowrap text-muted tabular-nums">{last}</span>
    </span>
  )
  return (
    <div
      role="row"
      data-thread={row.id}
      className={`relative grid min-h-11.5 items-center gap-x-3 border-b border-line px-3 py-1.5 last:border-b-0 hover:bg-hover ${threadCols(withCol)}`}
    >
      {withCol && (
        <span role="cell" className="flex min-w-0">
          <WithCell other={row.otherParty} />
        </span>
      )}
      <span role="rowheader" className="flex min-w-0 flex-col gap-1">
        <span className="flex min-w-0 items-center gap-2 text-ui text-ink">
          {project && <ProjectSquare project={project} />}
          {/* The whole row opens the thread. */}
          <Link
            to={`/communication/threads/${row.id}`}
            state={{ title }}
            title={title}
            className="min-w-0 truncate after:absolute after:inset-0 after:content-['']"
          >
            {title}
          </Link>
        </span>
        <UnderTitle state={state} className={NARROW}>
          {lastAt}
        </UnderTitle>
      </span>
      <span role="cell" className={`text-muted ${WIDE}`}>
        <Channel size={14} aria-hidden="true" />
        <span className="sr-only">{CHANNEL_NAME[row.channel]}</span>
      </span>
      <span role="cell" className={`flex ${MIDDLE}`}>
        {lastAt}
      </span>
      <span role="cell" className={`text-right text-ui text-ink tabular-nums ${WIDE}`}>
        {row.messageCount}
      </span>
      <span role="cell" className={`flex min-w-0 ${MIDDLE}`}>
        {state && <TurnChip state={state} />}
      </span>
    </div>
  )
}

/** A phone's card: the title and its date, then who and how it stands. */
function ThreadCard({ row }: { row: ThreadRow }) {
  const { party, title, state, last } = useThread(row)
  return (
    <li data-thread={row.id} className="border-b border-line last:border-b-0">
      <Link
        to={`/communication/threads/${row.id}`}
        state={{ title }}
        className="flex min-h-15 items-start gap-3 px-3 py-2.5"
      >
        {party ? <PartyMark party={party} size={32} /> : <span className="size-8" />}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <OneLine className="flex-1 text-row-head text-ink">{title}</OneLine>
            <span className="font-mono text-meta text-muted tabular-nums">{last}</span>
          </span>
          {/* The state goes under a name it leaves no room for. */}
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="flex min-w-min flex-1 items-baseline gap-1">
              <span
                style={nameRoom(partyName(party))}
                className={`w-0 max-w-max grow truncate text-meta text-muted ${party?.type === 'address' ? 'font-mono' : ''}`}
              >
                {partyName(party)}
              </span>
              <MoreParties more={row.otherParty.more} moreCc={row.otherParty.moreCc} />
            </span>
            {state && (
              <span
                className={`ml-auto shrink-0 text-meta whitespace-nowrap ${STATE_WORDS[state.kind]}`}
              >
                {state.words}
              </span>
            )}
          </span>
        </span>
      </Link>
    </li>
  )
}

/** How a card's state reads: red once late, in ink when it is yours to answer. */
const STATE_WORDS = {
  late: 'text-stop-t',
  awaiting: 'text-communication-t',
  yourTurn: 'font-medium text-ink',
  callBack: 'font-medium text-ink',
} as const
