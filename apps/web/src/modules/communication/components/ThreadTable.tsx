import type { ThreadRow } from '@ctws/contracts'
import { Link } from 'react-router-dom'
import { OneLine } from '../../../platform/ui/OneLine'
import { shortDay, ymd } from '../../../platform/time/dates'
import { useDelayed } from '../../../platform/time/useDelayed'
import { CHANNEL_ICON } from '../../../platform/ui/icons'
import { TABLE_HEAD } from '../../../platform/ui/tableHead'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { CHANNEL_NAME } from '../logic/filters'
import { followUpLine } from '../logic/followUp'
import { rowState, titleOf } from '../logic/threads'
import {
  MoreParties,
  nameRoom,
  PartyMark,
  partyName,
  StateChip,
  UnderTitle,
  WayMark,
  WithCell,
} from './Parties'

/** A table goes by its own width: with a pane open beside the page it gives up columns. */
export const TABLE = '@container/table'
/** Below 840 the channel and the count go; below 660 Last and State move under the title. */
const WIDE = '@max-[840px]/table:hidden'
const MIDDLE = '@max-[660px]/table:hidden'
const NARROW = '@min-[660px]/table:hidden'

const COLS = (withCol: boolean) =>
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

/** The threads as a table's rows, under its column heads; a card each on a phone. */
export function ThreadTable({
  rows,
  withCol = true,
  loading = false,
  waits = false,
}: {
  rows: readonly ThreadRow[]
  /** The Awaiting block: a phone's card says when to follow up, not the state. */
  waits?: boolean
  /** Without it when every row would name the same one: the With filter on one party. */
  withCol?: boolean
  loading?: boolean
}) {
  const cols = COLS(withCol)
  return (
    <>
      <div
        aria-hidden="true"
        className={`grid h-8 items-center gap-x-3 px-3 max-lg:hidden ${TABLE_HEAD} ${cols}`}
      >
        {withCol && <span>With</span>}
        <span>Thread</span>
        <span className={WIDE} />
        <span className={MIDDLE}>Last</span>
        <span className={`text-right ${WIDE}`}>Msgs</span>
        <span className={MIDDLE}>State</span>
      </div>
      {loading ? (
        <LoadingRows cols={cols} withCol={withCol} />
      ) : (
        <ul className="flex flex-col max-lg:py-1">
          {rows.map((row) => (
            <ThreadLine key={row.id} row={row} cols={cols} withCol={withCol} waits={waits} />
          ))}
        </ul>
      )}
    </>
  )
}

function ThreadLine({
  row,
  cols,
  withCol,
  waits,
}: {
  row: ThreadRow
  cols: string
  withCol: boolean
  waits: boolean
}) {
  const today = useAccountToday()
  const last = useLastDay()
  const project = useEveryProject().data?.find((p) => p.id === row.projectId)
  const party = row.otherParty.party
  const title = titleOf(row, party && partyName(party))
  const state = rowState(row, today)
  const Channel = CHANNEL_ICON[row.channel]
  const lastAt = (
    <span className="inline-flex items-center gap-1.5">
      <WayMark direction={row.direction} />
      <span className="font-mono text-meta whitespace-nowrap text-muted tabular-nums">
        {last(row.lastAt)}
      </span>
    </span>
  )
  return (
    <li data-thread={row.id} className="border-b border-line last:border-b-0">
      <Link
        to={`/communication/threads/${row.id}`}
        state={{ title }}
        className={`grid min-h-11.5 items-center gap-x-3 px-3 py-1.5 hover:bg-hover max-lg:hidden ${cols}`}
      >
        {withCol && <WithCell other={row.otherParty} />}
        <span className="flex min-w-0 flex-col gap-1">
          <span className="flex min-w-0 items-center gap-2 text-ui text-ink">
            {project && <ProjectSquare project={project} />}
            <span title={title} className="truncate">
              {title}
            </span>
          </span>
          <UnderTitle state={state} className={NARROW}>
            {lastAt}
          </UnderTitle>
        </span>
        <span className={`text-muted ${WIDE}`} title={CHANNEL_NAME[row.channel]}>
          <Channel size={14} aria-hidden="true" />
          <span className="sr-only">{CHANNEL_NAME[row.channel]}</span>
        </span>
        <span className={MIDDLE}>{lastAt}</span>
        <span className={`text-right text-ui text-ink tabular-nums ${WIDE}`}>
          {row.messageCount}
        </span>
        <span className={`flex min-w-0 ${MIDDLE}`}>{state && <StateChip state={state} />}</span>
      </Link>
      {/* A phone's card: the title and its date, then who and how it stands. */}
      <Link
        to={`/communication/threads/${row.id}`}
        state={{ title }}
        className="flex min-h-15 items-start gap-3 px-3 py-2.5 lg:hidden"
      >
        {party ? <PartyMark party={party} size={32} /> : <span className="size-8" />}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <OneLine className="flex-1 text-row-head text-ink">{title}</OneLine>
            <span className="font-mono text-meta text-muted tabular-nums">{last(row.lastAt)}</span>
          </span>
          {/* The label goes under a name it leaves no room for. */}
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
            {(waits ? row.awaiting?.followUpOn : state) && (
              <span className="ml-auto flex shrink-0">
                {waits ? (
                  <FollowUpWords on={row.awaiting?.followUpOn ?? null} />
                ) : (
                  state && <StateChip state={state} />
                )}
              </span>
            )}
          </span>
        </span>
      </Link>
    </li>
  )
}

/** Two grey rows in the table's own columns, after the first 300 ms. */
function LoadingRows({ cols, withCol }: { cols: string; withCol: boolean }) {
  const shown = useDelayed()
  if (!shown) return <div aria-busy="true" className="h-23" />
  return (
    <div aria-busy="true" className="flex flex-col">
      {[0, 1].map((i) => (
        <div
          key={i}
          className={`grid h-11.5 items-center gap-x-3 border-b border-line px-3 last:border-b-0 max-lg:flex ${cols}`}
        >
          {withCol && (
            <span className="flex items-center gap-2.5">
              <span className="size-6 shrink-0 rounded-full bg-line" />
              <span className="h-2.5 rounded-small bg-line" style={{ width: `${55 - i * 10}%` }} />
            </span>
          )}
          <span className="h-2.5 rounded-small bg-line" style={{ width: `${60 - i * 8}%` }} />
          <span className={WIDE} />
          <span className={`h-2.5 w-12 rounded-small bg-line ${MIDDLE}`} />
          <span className={WIDE} />
          <span className={MIDDLE} />
        </div>
      ))}
    </div>
  )
}

/** When to follow up, on a phone's Awaiting card: the day, or "Follow up was Oct 21" once late. */
function FollowUpWords({ on }: { on: string | null }) {
  const today = useAccountToday()
  if (!on) return null
  const late = on < today
  return (
    <span className={`shrink-0 text-meta whitespace-nowrap ${late ? 'text-stop-t' : 'text-muted'}`}>
      {late ? followUpLine(on, today) : shortDay(on, today)}
    </span>
  )
}
