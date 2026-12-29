import type { PersonId, ThreadRow } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import { useContext, useState } from 'react'
import { Link } from 'react-router-dom'
import { OneLine } from '../../../platform/ui/OneLine'
import { Block, BlockFailed } from '../../../platform/ui/Block'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import {
  CHANNEL_ICON,
  ForwardIcon,
  KIND_ICON,
  NewIcon,
  ReceivedIcon,
  SentIcon,
} from '../../../platform/ui/icons'
import { usePhone } from '../../../platform/ui/phone'
import { PhoneSection } from '../../../platform/ui/PhoneSection'
import { TABLE_HEAD } from '../../../platform/ui/tableHead'
import { useAccountToday } from '../../../shell/auth'
import { NewContext } from '../../../shell/creates'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { useRegistry } from '../../../shell/registry'
import { threadsQuery } from '../api'
import { rowState, titleOf } from '../logic/threads'
import { partyName, RoleTag, StateChip, UnderTitle } from './Parties'
import { useLastDay } from './ThreadTable'

/** The block's first page; "All N" reads the rest. */
const SHOWN = 10

/** A person's threads: the first page, or every one once All is pressed. */
export const personThreadsQuery = (personId: PersonId, all: boolean) =>
  threadsQuery({ with: `person:${personId}` }, all, SHOWN)

/**
 * By the block's own width: under 660, As and Last are under the title; under 480 the state is
 * there too, and the title has the whole line.
 */
const COLS =
  'grid-cols-[1.75rem_minmax(0,1fr)] @min-[480px]/table:grid-cols-[1.75rem_minmax(0,1fr)_12.5rem] @min-[660px]/table:grid-cols-[1.75rem_minmax(0,1fr)_3.5rem_6rem_12.5rem]'
const WIDE = '@max-[660px]/table:hidden'
const NARROW = '@min-[660px]/table:hidden'
const STATE = '@max-[480px]/table:hidden'
const STATE_UNDER = '@min-[480px]/table:hidden'

/**
 * A person's threads, one row each, with the role they had: Bcc in amber. A thread they were only
 * ever Bcc on is listed with no state, as it is not contact. Not drawn when there are none.
 */
export function PersonThreads({ personId, name }: { personId: PersonId; name: string }) {
  const [all, setAll] = useState(false)
  const threads = useQuery(personThreadsQuery(personId, all))
  const phone = usePhone()
  const rows = threads.data?.threads ?? []
  const total = threads.data?.total ?? 0
  if (isUnread(threads))
    return (
      <Block kind="communication" title="Communication">
        <BlockFailed what="threads" onRetry={() => void threads.refetch()} />
      </Block>
    )
  if (rows.length === 0) return null
  const more =
    !all && total > rows.length ? (
      <button
        type="button"
        onClick={() => setAll(true)}
        className="flex h-9 w-full items-center gap-1 border-t border-line px-3 text-ui text-muted hover:bg-hover hover:text-ink max-lg:h-11"
      >
        All {total}
        <ForwardIcon size={14} aria-hidden="true" />
      </button>
    ) : null
  if (phone)
    return (
      <PhoneSection
        icon={<KIND_ICON.communication size={14} />}
        title="Communication"
        count={total}
        foot={more}
      >
        {rows.map((t) => (
          <PhoneRow key={t.id} row={t} />
        ))}
      </PhoneSection>
    )
  return (
    <Block
      className="@container/table"
      kind="communication"
      title="Communication"
      count={total}
      actions={<LogWith name={name} />}
    >
      <div
        role="row"
        className={`grid ${COLS} items-center gap-3 border-b border-line px-3 ${TABLE_HEAD}`}
      >
        <span />
        <span role="columnheader">Thread</span>
        <span role="columnheader" className={WIDE}>
          As
        </span>
        <span role="columnheader" className={WIDE}>
          Last
        </span>
        <span role="columnheader" className={STATE}>
          State
        </span>
      </div>
      <ul>
        {rows.map((t) => (
          <DeskRow key={t.id} row={t} />
        ))}
      </ul>
      {more}
    </Block>
  )
}

/** Which way the last message went, received in communication's colour; a call or a meeting by its channel. */
function Mark({ row }: { row: ThreadRow }) {
  const Icon =
    row.channel !== 'email'
      ? CHANNEL_ICON[row.channel]
      : row.direction === 'sent'
        ? SentIcon
        : ReceivedIcon
  const tint =
    row.channel !== 'email'
      ? 'text-muted'
      : row.direction === 'sent'
        ? 'bg-hover text-muted'
        : 'bg-communication-bg text-communication-t'
  return (
    <span
      title={row.direction === 'sent' ? 'Sent' : 'Received'}
      className={`inline-grid size-6 shrink-0 place-items-center rounded-control ${tint}`}
    >
      <Icon size={14} aria-hidden="true" />
    </span>
  )
}

function useRow(row: ThreadRow) {
  const today = useAccountToday()
  const project = useEveryProject().data?.find((p) => p.id === row.projectId)
  const title = titleOf(row, partyName(row.otherParty.party))
  // Bcc only: not one I wait for, nor whose turn it is.
  const state = row.partyRole?.bccOnly ? null : rowState(row, today)
  return { project, title, state, role: row.partyRole?.role ?? null }
}

function DeskRow({ row }: { row: ThreadRow }) {
  const last = useLastDay()
  const { project, title, state, role } = useRow(row)
  const as = role && <RoleTag role={role} />
  const chip = state && <StateChip state={state} />
  const lastAt = (
    <span className="font-mono text-meta whitespace-nowrap text-muted tabular-nums">
      {last(row.lastAt)}
    </span>
  )
  return (
    <li className="border-b border-line last:border-b-0">
      <Link
        to={`/communication/threads/${row.id}`}
        state={{ title }}
        className={`grid ${COLS} min-h-11.5 items-center gap-3 px-3 py-1.5 hover:bg-hover`}
      >
        <Mark row={row} />
        <span className="flex min-w-0 flex-col gap-1">
          <span className="flex min-w-0 items-center gap-2">
            {project && <ProjectSquare project={project} />}
            <span title={title} className="truncate text-ui text-ink">
              {title}
            </span>
          </span>
          <UnderTitle state={state} className={NARROW} stateClass={STATE_UNDER}>
            {as}
            {lastAt}
          </UnderTitle>
        </span>
        <span className={WIDE}>{as}</span>
        <span className={WIDE}>{lastAt}</span>
        <span className={STATE}>{chip}</span>
      </Link>
    </li>
  )
}

function PhoneRow({ row }: { row: ThreadRow }) {
  const last = useLastDay()
  const { title, state, role } = useRow(row)
  return (
    <li className="border-b border-line last:border-b-0">
      <Link
        to={`/communication/threads/${row.id}`}
        state={{ title }}
        className="flex min-h-15 items-start gap-3 px-3.5 py-2.5"
      >
        <Mark row={row} />
        <span className="flex min-w-0 flex-1 flex-col">
          <OneLine className="text-row-head text-ink">{title}</OneLine>
          {state && (
            <span className="text-row-sub text-muted">
              {/* The day never breaks: the line does, before it. */}
              {state.day ? (
                <>
                  {state.words.slice(0, -state.day.length)}
                  <span className="whitespace-nowrap">{state.day}</span>
                </>
              ) : (
                state.words
              )}
            </span>
          )}
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <span className="font-mono text-meta text-muted tabular-nums">{last(row.lastAt)}</span>
          {role && <RoleTag role={role} />}
        </span>
      </Link>
    </li>
  )
}

/** The block's +: a message with them. */
function LogWith({ name }: { name: string }) {
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'communication')
  if (!creator) return null
  return (
    <button
      type="button"
      aria-label={`Log a message with ${name}`}
      // The page is theirs: the frame makes it with them.
      onClick={() => openNew(creator, { opens: false })}
      className={ICON_BUTTON}
    >
      <NewIcon size={16} aria-hidden="true" />
    </button>
  )
}
