import type { AwaitingRow, OrganisationInTouch } from '@ctws/contracts'
import { avatarInitials } from '@ctws/core'
import { useQuery } from '@tanstack/react-query'
import { useContext, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { keyLabel } from '../../../platform/keyboard/keys'
import { shortDay, ymd } from '../../../platform/time/dates'
import { Avatar } from '../../../platform/ui/Avatar'
import { Block, BlockFailed } from '../../../platform/ui/Block'
import { BUTTON, KEY } from '../../../platform/ui/buttonStyles'
import { FollowUpIcon, NewIcon, ReceivedIcon, SentIcon } from '../../../platform/ui/icons'
import { PageHead } from '../../../platform/ui/PageHead'
import { TABLE_HEAD } from '../../../platform/ui/tableHead'
import { StageLabel } from '../../../platform/ui/StageLabel'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { NewContext } from '../../../shell/creates'
import { ModuleEmpty } from '../../../shell/layout'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { useRegistry } from '../../../shell/registry'
import { OrganisationMark } from '../../organisations'
import { usePeople } from '../../people'
import { overviewQuery } from '../api'
import { AwaitingActions } from '../components/AwaitingActions'
import { followUpChip, followUpTone, nextWords } from '../logic/followUp'

/** Each table shows this many before "All N". */
const SHOWN = 5

/** A day or a state's chip, in its tone: red when late, amber when near, grey after. */
export const TONE = {
  late: 'bg-stop-bg text-stop-t',
  soon: 'bg-warn-bg text-warn-t',
  later: 'bg-hover text-muted',
} as const

/**
 * The communication overview: who has not replied, and where each
 * organisation in touch stands: the table for "which firm is at which step".
 */
export function CommunicationOverview() {
  const overview = useQuery(overviewQuery())
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'communication')
  if (overview.isSuccess && overview.data.awaiting.length + overview.data.inTouch.length === 0)
    return <ModuleEmpty kind="communication" says="Log a message" />
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <PageHead>Communication</PageHead>
        </div>
        {creator && (
          <button
            type="button"
            onClick={() => openNew(creator, { opens: true })}
            // A frame, as every overview's: the ink is the tab bar's capture.
            className={BUTTON.secondary}
          >
            <NewIcon size={16} aria-hidden="true" />
            Log a message
            <kbd className={`${KEY} max-lg:hidden`}>{keyLabel('N X')}</kbd>
          </button>
        )}
      </div>
      {overview.isError ? (
        <BlockFailed what="communication" onRetry={() => void overview.refetch()} />
      ) : (
        <>
          <Awaiting rows={overview.data?.awaiting ?? []} done={overview.isSuccess} />
          <InTouch rows={overview.data?.inTouch ?? []} done={overview.isSuccess} />
        </>
      )}
    </div>
  )
}

/**
 * A table goes by its own width, not the window's: with a form open beside the page it gives up
 * columns, so that the names keep their room. On a phone a row is a card, with all of them.
 */
const TABLE = '@container/table'
/** A column only a table of 840 has room for, and one that wants 660. */
const WIDE = 'lg:@max-[840px]/table:hidden'
const MIDDLE = 'lg:@max-[660px]/table:hidden'

/** A table's head row: the columns' names, in `cols`, each with when it shows. */
function Heads({
  cols,
  names,
}: {
  cols: string
  names: readonly (readonly [name: string, shows?: string])[]
}) {
  return (
    <div
      aria-hidden="true"
      // On a phone a row is a card, named first: no column heads over it.
      className={`grid h-8 items-center gap-x-3 px-3 max-lg:hidden ${TABLE_HEAD} ${cols}`}
    >
      {names.map(([name, shows], i) => (
        <span key={i} className={shows}>
          {name}
        </span>
      ))}
    </div>
  )
}

/** "All N": the rest of a table, in place. */
function More({ rows, shown, onAll }: { rows: number; shown: number; onAll: () => void }) {
  if (rows <= shown) return null
  return (
    <button
      type="button"
      onClick={onAll}
      className="flex h-9 max-lg:h-11 w-full items-center border-t border-line px-3 text-ui text-muted hover:bg-hover hover:text-ink"
    >
      All {rows}
    </button>
  )
}

// The actions have a width of their own, so the heads line up over rows that have them.
const AWAITING_COLS =
  'grid-cols-[minmax(0,1fr)_8rem_12rem] @[660px]/table:grid-cols-[minmax(0,1fr)_4.5rem_4.5rem_8rem_12rem] @[840px]/table:grid-cols-[minmax(0,1.2fr)_minmax(0,1.6fr)_4.5rem_4.5rem_8rem_12rem]'

function Awaiting({ rows, done }: { rows: AwaitingRow[]; done: boolean }) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, SHOWN)
  return (
    <Block
      className={TABLE}
      kind="communication"
      title="Awaiting reply"
      count={rows.length}
      empty={done && rows.length === 0 ? 'None' : null}
    >
      <Heads
        cols={AWAITING_COLS}
        names={[
          ['With'],
          ['About', WIDE],
          ['Sent', MIDDLE],
          ['Waiting', MIDDLE],
          ['Follow up'],
          [''],
        ]}
      />
      <ul className="flex flex-col">
        {shown.map((r) => (
          <AwaitingLine key={r.id} row={r} />
        ))}
      </ul>
      <More rows={rows.length} shown={shown.length} onAll={() => setAll(true)} />
    </Block>
  )
}

function AwaitingLine({ row }: { row: AwaitingRow }) {
  const today = useAccountToday()
  const timeZone = useTimeZone()
  const sent = ymd(new Date(row.occurredAt), timeZone)
  return (
    <li
      data-awaiting={row.id}
      // On a phone, a card: who, then what about, then the rest as its tags, then its actions.
      className={`grid min-h-12 items-center gap-x-3 border-b border-line px-3 py-1.5 last:border-b-0 ${AWAITING_COLS} max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:gap-x-3 max-lg:gap-y-1.5 max-lg:py-3`}
    >
      <span className="contents max-lg:block max-lg:basis-full">
        <With row={row} />
      </span>
      <About projectId={row.projectId} to={`/communication/${row.id}`}>
        {row.subject ?? 'No subject'}
      </About>
      <span className={`font-mono text-meta text-muted tabular-nums ${MIDDLE}`}>
        {sent === today ? 'Today' : shortDay(sent, today)}
      </span>
      <span className={`text-ui text-ink ${MIDDLE}`}>
        {row.waitingDays === 1 ? '1 day' : `${row.waitingDays} days`}
      </span>
      <span>
        {row.followUpOn && (
          <span
            className={`inline-flex h-6 items-center gap-1 rounded-control px-2 text-meta font-medium ${TONE[followUpTone(row.followUpOn, today)]}`}
          >
            <FollowUpIcon size={12} aria-hidden="true" />
            {followUpChip(row.followUpOn, today)}
          </span>
        )}
      </span>
      <span className="contents max-lg:block max-lg:basis-full">
        <AwaitingActions message={row} later="pick" />
      </span>
    </li>
  )
}

/** Who it is with: the first person, by avatar and name, and their organisation under it. */
function With({ row }: { row: AwaitingRow }) {
  const people = usePeople()
  const person = row.parties.find((p) => p.type === 'person')
  const org = row.parties.find((p) => p.type === 'organisation')
  if (!person && !org) return <span className="text-ui text-muted">No one</span>
  if (!person)
    return (
      <span className="flex min-w-0 items-center gap-2.5">
        <OrganisationMark name={org!.name} />
        <span className="truncate text-ui text-ink">{org!.name}</span>
      </span>
    )
  const known = people.data?.find((p) => p.id === person.id)
  // Where they work now, under the name, when the message does not name it itself.
  const works = org?.name ?? known?.roles.find((r) => r.to === null)?.organisationName
  return (
    <Link
      to={`/people/${person.id}`}
      className="flex min-w-0 items-center gap-2.5 hover:underline max-lg:min-h-11"
    >
      <Avatar
        photo={known?.avatarId ?? null}
        initials={known ? avatarInitials(known) : ([...person.name][0] ?? '')}
      />
      <span className="flex min-w-0 flex-col">
        <span className="truncate text-ui text-ink">{person.name}</span>
        {works && <span className="truncate text-meta text-muted">{works}</span>}
      </span>
    </Link>
  )
}

/** What it is about: its project's square and the subject, opening the message. */
function About({
  projectId,
  to,
  children,
}: {
  projectId: string | null
  to: string
  children: ReactNode
}) {
  const project = useEveryProject().data?.find((p) => p.id === projectId)
  return (
    <Link
      to={to}
      // A line of its own in a phone's card.
      className={`flex min-w-0 items-center gap-2 text-ui text-ink hover:underline max-lg:min-h-11 max-lg:basis-full ${WIDE}`}
    >
      {project && <ProjectSquare project={project} />}
      <span className="truncate">{children}</span>
    </Link>
  )
}

const IN_TOUCH_COLS =
  'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_9rem] @[660px]/table:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,2fr)_9rem] @[840px]/table:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,2fr)_9rem]'

function InTouch({ rows, done }: { rows: OrganisationInTouch[]; done: boolean }) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, SHOWN)
  return (
    <Block
      className={TABLE}
      kind="organisation"
      title="Organisations in touch"
      count="Last 30 days"
      empty={done && rows.length === 0 ? 'None in the last 30 days' : null}
    >
      <Heads
        cols={IN_TOUCH_COLS}
        names={[['Organisation'], ['Project', MIDDLE], ['Stage', WIDE], ['Last contact'], ['Next']]}
      />
      <ul className="flex flex-col">
        {shown.map((r) => (
          <InTouchLine key={r.organisationId} row={r} />
        ))}
      </ul>
      <More rows={rows.length} shown={shown.length} onAll={() => setAll(true)} />
    </Block>
  )
}

function InTouchLine({ row }: { row: OrganisationInTouch }) {
  const today = useAccountToday()
  const timeZone = useTimeZone()
  const project = useEveryProject().data?.find((p) => p.id === row.standing?.projectId)
  const day = ymd(new Date(row.lastContact.occurredAt), timeZone)
  const Way = row.lastContact.direction === 'sent' ? SentIcon : ReceivedIcon
  const next = nextWords(row.next, today)
  return (
    <li
      data-in-touch={row.organisationId}
      className={`grid min-h-11 items-center gap-x-3 border-b border-line px-3 last:border-b-0 ${IN_TOUCH_COLS} max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:gap-x-3 max-lg:gap-y-1.5 max-lg:py-3`}
    >
      <Link
        to={`/organisations/${row.organisationId}`}
        className="flex min-w-0 items-center gap-2.5 text-ui text-ink hover:underline max-lg:basis-full max-lg:min-h-11"
      >
        <OrganisationMark name={row.organisationName} />
        <span className="truncate">{row.organisationName}</span>
      </Link>
      <span className={`min-w-0 ${MIDDLE}`}>
        {row.standing && (
          <Link
            to={`/projects/${row.standing.projectId}`}
            className="flex min-w-0 items-center gap-2 text-ui text-ink hover:underline max-lg:tap"
          >
            {project && <ProjectSquare project={project} />}
            <span className="truncate">{row.standing.projectName}</span>
          </Link>
        )}
      </span>
      <span className={`flex min-w-0 ${WIDE}`}>
        {row.standing?.stage && <StageLabel name={row.standing.stage} quiet={false} />}
      </span>
      <Link
        to={`/communication/${row.lastContact.communicationId}`}
        className="flex min-w-0 items-center gap-2.5 text-ui text-ink hover:underline max-lg:order-last max-lg:basis-full max-lg:min-h-11"
      >
        <span className="inline-grid size-6 shrink-0 place-items-center rounded-control bg-communication-bg text-communication">
          <Way size={14} aria-hidden="true" />
          <span className="sr-only">
            {row.lastContact.direction === 'sent' ? 'Sent' : 'Received'}
          </span>
        </span>
        <span className="w-12 shrink-0 font-mono text-meta text-muted tabular-nums">
          {day === today ? 'Today' : shortDay(day, today)}
        </span>
        <span className="truncate">{row.lastContact.subject ?? 'No subject'}</span>
      </Link>
      <span>
        {next.tone === 'later' ? (
          <span className="text-meta text-muted">{next.text}</span>
        ) : (
          <span
            className={`inline-flex h-6 items-center rounded-control px-2 text-meta font-medium ${TONE[next.tone]}`}
          >
            {next.text}
          </span>
        )}
      </span>
    </li>
  )
}
