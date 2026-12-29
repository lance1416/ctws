import type { OrganisationInTouch } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useContext, useState, type ComponentProps, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { keyLabel } from '../../../platform/keyboard/keys'
import { usePhone } from '../../../platform/ui/phone'
import { Block, BlockFailed } from '../../../platform/ui/Block'
import { BUTTON, ICON_BUTTON, KEY_ON_INK } from '../../../platform/ui/buttonStyles'
import {
  AwaitingIcon,
  ForwardIcon,
  NewIcon,
  ReceivedIcon,
  SentIcon,
} from '../../../platform/ui/icons'
import { dayColumn } from '../../../platform/ui/columns'
import { PageHead } from '../../../platform/ui/PageHead'
import { MORE_PATH, PhoneHead } from '../../../shell/layout'
import { TABLE_HEAD } from '../../../platform/ui/tableHead'
import { StageLabel } from '../../../platform/ui/StageLabel'
import { useAccountToday } from '../../../shell/auth'
import { NewContext } from '../../../shell/creates'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { useRegistry } from '../../../shell/registry'
import { OrganisationMark } from '../../organisations'
import { overviewQuery, threadsQuery } from '../api'
import { FilterBar } from '../components/FilterBar'
import { FilterPhone } from '../components/FilterSheet'
import { TABLE, ThreadTable, useLastDay } from '../components/ThreadTable'
import { useFilters } from '../hooks/useFilters'
import { activeCount, noneSentence } from '../logic/filters'
import { nextWords } from '../logic/followUp'

/** The Threads block shows this many before "All N". */
const SHOWN = 10

/** A day or a state's chip, in its tone: red when late, amber when near, grey after. */
export const TONE = {
  late: 'bg-stop-bg text-stop-t',
  soon: 'bg-warn-bg text-warn-t',
  later: 'bg-hover text-muted',
} as const

/**
 * The communication overview: the filters, the threads that wait for a reply, every thread
 * newest first, and where each organisation in touch stands.
 */
export function CommunicationOverview() {
  const { filters, names, query, clear } = useFilters()
  const [all, setAll] = useState(false)
  const phone = usePhone()
  const threads = useQuery(threadsQuery(query, all, SHOWN))
  const awaiting = useQuery({
    ...threadsQuery({ ...query, awaiting: 'true' }, true),
    enabled: !filters.awaiting,
  })
  const filtered = activeCount(filters) > 0
  const total = threads.data?.total ?? null
  const nothing = !filtered && total === 0
  const awaitingRows = awaiting.data?.threads ?? []
  // One party chosen: every row would name them.
  const withCol = filters.with === undefined
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-2.5">
        <PhoneHead
          title="Communication"
          back={{ to: MORE_PATH, label: 'More' }}
          actions={<PhoneLogButton />}
        />
        <div className="flex items-center gap-3 max-lg:hidden">
          <div className="flex-1">
            <PageHead>Communication</PageHead>
          </div>
          <LogButton />
        </div>
        {phone ? <FilterPhone /> : <FilterBar total={threads.isSuccess ? total : null} />}
      </div>
      {!filters.awaiting && !nothing && (awaiting.isPending || awaitingRows.length > 0) && (
        <Section
          phone={phone}
          badge={{ icon: AwaitingIcon, tint: 'bg-communication-bg text-communication-t' }}
          title="Awaiting reply"
          count={awaiting.isSuccess ? awaitingRows.length : undefined}
        >
          {awaiting.isError ? (
            <BlockFailed what="threads" onRetry={() => void awaiting.refetch()} />
          ) : (
            <ThreadTable rows={awaitingRows} withCol={withCol} loading={awaiting.isPending} waits />
          )}
        </Section>
      )}
      <Section phone={phone} kind="communication" title="Threads" count={total ?? undefined}>
        {threads.isError ? (
          <BlockFailed what="threads" onRetry={() => void threads.refetch()} />
        ) : nothing ? (
          <div className="flex flex-col items-start gap-3 px-4 py-4">
            <p className="text-ui text-ink">Nothing logged yet.</p>
            <LogButton quiet />
          </div>
        ) : threads.isSuccess && total === 0 ? (
          <div className="flex flex-col items-start gap-3 px-4 py-4">
            <p className="text-ui text-ink">{noneSentence(filters, names)}</p>
            <button type="button" onClick={clear} className={BUTTON.secondary}>
              Clear filters
            </button>
          </div>
        ) : (
          <>
            <ThreadTable
              rows={threads.data?.threads ?? []}
              withCol={withCol}
              loading={threads.isPending}
            />
            {!all && total !== null && total > (threads.data?.threads.length ?? 0) && (
              <button
                type="button"
                onClick={() => setAll(true)}
                className="flex h-9 w-full items-center gap-1 border-t border-line px-3 text-ui text-muted hover:bg-hover hover:text-ink max-lg:h-11"
              >
                All {total}
                <ForwardIcon size={14} aria-hidden="true" />
              </button>
            )}
          </>
        )}
      </Section>
      {!nothing && <InTouchBlock />}
    </div>
  )
}

/**
 * A block of the overview: on the desk a table's block; on a phone, a card of rows under its name
 * in small capitals.
 */
function Section({
  phone,
  title,
  count,
  children,
  ...look
}: {
  phone: boolean
  title: string
  count: number | undefined
  children: ReactNode
} & Pick<ComponentProps<typeof Block>, 'kind' | 'badge'>) {
  if (phone)
    return (
      <section aria-label={title} className="flex flex-col gap-1.5">
        <h2 className="px-3.5 text-overline text-muted uppercase">{title}</h2>
        <div className="overflow-hidden rounded-phone border border-line bg-panel">{children}</div>
      </section>
    )
  return (
    <Block className={TABLE} title={title} count={count} {...look}>
      {children}
    </Block>
  )
}

/** Log a message, with its keys: on the page's head, and in an empty Threads block. */
function LogButton({ quiet = false }: { quiet?: boolean }) {
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'communication')
  if (!creator) return null
  return (
    <button
      type="button"
      onClick={() => openNew(creator, { opens: true })}
      className={quiet ? BUTTON.secondary : `${BUTTON.primary} max-lg:hidden`}
    >
      <NewIcon size={16} aria-hidden="true" />
      Log a message
      {!quiet && <kbd className={`${KEY_ON_INK} max-lg:hidden`}>{keyLabel('N X')}</kbd>}
    </button>
  )
}

/** The "+" of a phone's title bar: always there, as New note is on Notes. */
function PhoneLogButton() {
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'communication')
  if (!creator) return null
  return (
    <button
      type="button"
      aria-label="Log a message"
      onClick={() => openNew(creator, { opens: true })}
      className={`${ICON_BUTTON} size-11`}
    >
      <NewIcon size={20} aria-hidden="true" />
    </button>
  )
}

/** Organisations in touch lately, under the threads. */
function InTouchBlock() {
  const overview = useQuery(overviewQuery())
  if (overview.isError)
    return (
      <Block kind="organisation" title="Organisations in touch">
        <BlockFailed what="organisations" onRetry={() => void overview.refetch()} />
      </Block>
    )
  return <InTouch rows={overview.data?.inTouch ?? []} done={overview.isSuccess} />
}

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

const IN_TOUCH_COLS =
  'grid-cols-[minmax(0,1fr)_minmax(0,1fr)_9rem] @[660px]/table:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,2fr)_9rem] @[840px]/table:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)_minmax(0,0.9fr)_minmax(0,2fr)_9rem]'

function InTouch({ rows, done }: { rows: OrganisationInTouch[]; done: boolean }) {
  const [all, setAll] = useState(false)
  const shown = all ? rows : rows.slice(0, SHOWN)
  const last = useLastDay()
  const width = dayColumn(
    shown.map((r) => last(r.lastContact.occurredAt)),
    3,
  )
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
          <InTouchLine key={r.organisationId} row={r} dayWidth={width} />
        ))}
      </ul>
      <More rows={rows.length} shown={shown.length} onAll={() => setAll(true)} />
    </Block>
  )
}

/**
 * On a phone a row's lines start where the organisation's name does, past its icon (24 and a gap of
 * 10); the two lines with an icon of their own start with that, at the row's edge.
 */
const FULL_LINE = 'max-lg:-ml-8.5 max-lg:basis-[calc(100%+2.125rem)]'

function InTouchLine({
  row,
  dayWidth,
}: {
  row: OrganisationInTouch
  /** Of the last contact's day, the same down the table. */
  dayWidth: { minWidth: string }
}) {
  const today = useAccountToday()
  const last = useLastDay()
  const project = useEveryProject().data?.find((p) => p.id === row.standing?.projectId)
  const Way = row.lastContact.direction === 'sent' ? SentIcon : ReceivedIcon
  const next = nextWords(row.next, today)
  return (
    <li
      data-in-touch={row.organisationId}
      className={`grid min-h-11 items-center gap-x-3 border-b border-line px-3 last:border-b-0 ${IN_TOUCH_COLS} max-lg:flex max-lg:flex-wrap max-lg:items-center max-lg:gap-x-3 max-lg:gap-y-1.5 max-lg:py-3 max-lg:pl-11.5`}
    >
      <Link
        to={`/organisations/${row.organisationId}`}
        className={`flex min-w-0 items-center gap-2.5 text-ui text-ink hover:underline max-lg:min-h-11 ${FULL_LINE}`}
      >
        <OrganisationMark name={row.organisationName} />
        <span className="truncate">{row.organisationName}</span>
      </Link>
      <span className={`min-w-0 max-lg:empty:hidden ${MIDDLE}`}>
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
      <span className={`flex min-w-0 max-lg:empty:hidden ${WIDE}`}>
        {row.standing?.stage && <StageLabel name={row.standing.stage} quiet={false} />}
      </span>
      <Link
        to={`/communication/${row.lastContact.communicationId}`}
        className={`flex min-w-0 items-center gap-2.5 text-ui text-ink hover:underline max-lg:order-last max-lg:min-h-11 ${FULL_LINE}`}
      >
        <span className="inline-grid size-6 shrink-0 place-items-center rounded-control bg-communication-bg text-communication-t">
          <Way size={14} aria-hidden="true" />
          <span className="sr-only">
            {row.lastContact.direction === 'sent' ? 'Sent' : 'Received'}
          </span>
        </span>
        <span
          style={dayWidth}
          className="shrink-0 font-mono text-meta whitespace-nowrap text-muted tabular-nums"
        >
          {last(row.lastContact.occurredAt)}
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
