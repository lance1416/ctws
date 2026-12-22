import type { PersonId, ThreadRow } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useContext } from 'react'
import { Link } from 'react-router-dom'
import { Block } from '../../../platform/ui/Block'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { CHANNEL_ICON, KIND_ICON, NewIcon } from '../../../platform/ui/icons'
import { usePhone } from '../../../platform/ui/phone'
import { PhoneSection } from '../../../platform/ui/PhoneSection'
import { TABLE_HEAD } from '../../../platform/ui/tableHead'
import { useAccountToday } from '../../../shell/auth'
import { NewContext } from '../../../shell/creates'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { useRegistry } from '../../../shell/registry'
import { threadsQuery } from '../api'
import { rowState, titleOf } from '../logic/threads'
import { partyName, RoleTag, StateChip, WayMark } from './Parties'
import { useLastDay } from './ThreadTable'

const COLS = 'grid-cols-[1.75rem_minmax(0,1fr)_3.5rem_4.5rem_10rem]'

/**
 * A person's threads, one row each, with the role they had: Bcc in amber. A thread they were only
 * ever Bcc on is listed with no state, as it is not contact. Not drawn when there are none.
 */
export function PersonThreads({ personId, name }: { personId: PersonId; name: string }) {
  const threads = useQuery(threadsQuery({ with: `person:${personId}` }, true))
  const phone = usePhone()
  const rows = threads.data?.threads ?? []
  if (rows.length === 0) return null
  if (phone)
    return (
      <PhoneSection
        icon={<KIND_ICON.communication size={14} />}
        title="Communication"
        count={rows.length}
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
      count={rows.length}
      actions={<LogWith name={name} />}
    >
      <div
        role="row"
        className={`grid ${COLS} items-center gap-3 border-b border-line px-3 ${TABLE_HEAD}`}
      >
        <span />
        <span role="columnheader">Thread</span>
        <span role="columnheader">As</span>
        <span role="columnheader">Last</span>
        <span role="columnheader">State</span>
      </div>
      <ul>
        {rows.map((t) => (
          <DeskRow key={t.id} row={t} />
        ))}
      </ul>
    </Block>
  )
}

function Mark({ row }: { row: ThreadRow }) {
  if (row.channel === 'email') return <WayMark direction={row.direction} boxed />
  const Channel = CHANNEL_ICON[row.channel]
  return (
    <span className="inline-grid size-6 shrink-0 place-items-center rounded-control bg-communication-bg text-communication">
      <Channel size={14} aria-hidden="true" />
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
  return (
    <li className="border-b border-line last:border-b-0">
      <Link
        to={`/communication/threads/${row.id}`}
        state={{ title }}
        className={`grid ${COLS} min-h-11.5 items-center gap-3 px-3 hover:bg-hover`}
      >
        <Mark row={row} />
        <span className="flex min-w-0 items-center gap-2">
          {project && <ProjectSquare project={project} />}
          <span className="truncate text-ui text-ink">{title}</span>
        </span>
        <span>{role && <RoleTag role={role} />}</span>
        <span className="font-mono text-meta text-muted tabular-nums">{last(row.lastAt)}</span>
        <span>{state && <StateChip state={state} />}</span>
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
          <span className="truncate text-row-head text-ink">{title}</span>
          {state && <span className="text-row-sub text-muted">{state.words}</span>}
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
