import type { Connection } from '@ctws/contracts'
import { type RefObject, useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { useSaveGate } from '../../platform/http/online'
import { type Action, ActionMenu } from '../../platform/ui/ActionMenu'
import { focusAfterSaved } from '../../platform/ui/focusAfter'
import { DisconnectIcon, EditIcon, OpenFullIcon, OpenPageIcon } from '../../platform/ui/icons'
import { UNDERLINE } from '../../platform/ui/buttonStyles'
import { LAYER } from '../../platform/ui/layers'
import { usePhone } from '../../platform/ui/phone'
import { StatusMark } from '../../platform/ui/StatusMark'
import { type Inspectable, OpensBeside, useIsOpen } from '../inspector/narrow'
import type { Subject } from '../layout/subject'
import { useRegistry } from '../registry'
import type { AskedJob } from './askedJob'
import { useConnect } from './ConnectProvider'
import {
  type Clock,
  ConnectionMark,
  DueChip,
  dueOf,
  endChips,
  middleFact,
  underLine,
} from './facts'
import { useDisconnect } from './useDisconnect'
import { peopleLine, viasOf, whyLines } from './why'

/**
 * Six columns where the list is wide; where it is narrow the fact goes beside the name and the
 * chip beside the reason, each as wide as it is: a long chip takes nothing from the name.
 * What spans the chip’s column adds nothing to its width: contained.
 */
const GRID = `grid content-center items-center gap-x-3 [grid-template-areas:'mark_name_name_fact_more'_'mark_why_chip_chip_more'_'mark_under_under_under_more'] grid-cols-[1.75rem_minmax(0,1fr)_minmax(max-content,0fr)_auto_auto] @min-[620px]/connections:[grid-template-areas:'mark_name_why_fact_chip_more'_'mark_under_why_fact_chip_more'] @min-[620px]/connections:grid-cols-[1.75rem_minmax(0,1.25fr)_minmax(0,1fr)_7.75rem_minmax(8rem,max-content)_auto]`

/** What a row opens: a meeting, on its day. */
export const thingOf = (row: Connection): Inspectable =>
  row.type === 'meeting' && row.recurrenceId
    ? { type: row.type, id: row.id, at: row.recurrenceId }
    : { type: row.type, id: row.id }

/** One thing connected to `of`: its name, which opens it, why it is there, its facts, its "…". */
export function ConnectionRow({ row, of, clock }: { row: Connection; of: Subject; clock: Clock }) {
  const li = useRef<HTMLLIElement>(null)
  const relation = useRegistry().relationFor(row.type)
  const at = row.type === 'meeting' ? row.recurrenceId : undefined
  const to = relation.to(row.id) + (at ? `?${new URLSearchParams({ at })}` : '')
  const thing = thingOf(row)
  const isOpen = useIsOpen(thing)
  const who = peopleLine(row)
  const why = [...(who ? [who] : []), ...whyLines(row, of)]
  const under = underLine(row, of.type === 'project' ? of.id : null)
  // Where it is narrow, why it is there and the line under its name are one.
  const isOneLine = under !== null
  const fact = middleFact(row, clock)
  const held = row.type === 'meeting' ? row.earlier : 0
  const chips = endChips(row, clock)
  const name = `line-clamp-2 max-w-full wrap-anywhere text-ui font-medium text-ink after:absolute after:inset-0 after:content-[''] max-lg:text-prose`
  // What is cut in it, whole on hover, wherever the pointer is.
  const whole = [row.title, ...why].join('\n')
  return (
    <li
      ref={li}
      data-connection={row.id}
      title={whole}
      data-open={isOpen || undefined}
      className={`relative ${GRID} min-h-10 border-t border-line py-1.5 pr-1.5 pl-(--edge) hover:bg-hover has-[a:focus-visible]:bg-hover data-open:bg-hover data-open:shadow-[inset_2px_0_0_var(--color-task)] max-lg:min-h-14`}
    >
      <span className="flex justify-center [grid-area:mark]">
        <ConnectionMark thing={row} />
      </span>
      <span
        // With no line under it, it stands in the middle of the row.
        className={`flex min-w-0 [grid-area:name] @max-[619px]/connections:contain-inline-size ${under ? '' : '@min-[620px]/connections:[grid-row-end:under-end]'} ${under || why.length > 0 ? '' : '@max-[619px]/connections:[grid-row-end:under-end]'}`}
      >
        {/* A project is a place to work in: it opens its own page. */}
        {row.type === 'project' ? (
          <Link to={to} className={name}>
            {row.title}
          </Link>
        ) : (
          <OpensBeside thing={thing} to={to} className={name}>
            {row.title}
          </OpensBeside>
        )}
      </span>
      {under && (
        <span
          className={`flex min-w-0 flex-wrap items-center gap-x-3 text-meta text-muted [grid-area:under] @max-[619px]/connections:contain-inline-size ${chips ? '@max-[619px]/connections:[grid-area:why]' : ''}`}
        >
          {isOneLine &&
            why.map((line) => (
              <span
                key={line}
                className="line-clamp-2 wrap-anywhere @min-[620px]/connections:hidden"
              >
                {line}
              </span>
            ))}
          {under}
        </span>
      )}
      <span
        // As far as nothing stands beside it.
        className={`flex min-w-0 flex-col text-ui text-muted [grid-row:why] @max-[619px]/connections:contain-inline-size ${isOneLine ? '@max-[619px]/connections:hidden' : '@max-[619px]/connections:text-meta'} ${chips ? '[grid-column:why]' : '[grid-column:why-start/chip-end]'} ${fact ? '@min-[620px]/connections:[grid-column:why]' : chips ? '@min-[620px]/connections:[grid-column:why-start/fact-end]' : ''}`}
      >
        {why.map((line) => (
          <span key={line} className="line-clamp-2 wrap-anywhere">
            {line}
          </span>
        ))}
      </span>
      <span
        className={`justify-self-end text-meta text-muted tabular-nums [grid-area:fact] ${under || chips || why.length > 0 ? '' : '@max-[619px]/connections:[grid-row-end:under-end]'} @min-[620px]/connections:justify-self-start`}
      >
        {fact}
        {held > 0 && at && relation.earlierTo && (
          <Link
            to={relation.earlierTo(row.id, at)}
            aria-label={`${held} earlier, ${row.title}`}
            className={`relative ${LAYER.raised} ml-2 whitespace-nowrap ${UNDERLINE} max-lg:tap @max-[420px]/connections:ml-auto @max-[420px]/connections:block @max-[420px]/connections:w-max @min-[620px]/connections:ml-0 @min-[620px]/connections:block @min-[620px]/connections:w-max`}
          >
            {held} earlier
          </Link>
        )}
      </span>
      <span className="flex min-w-0 flex-wrap items-center justify-end gap-1 [grid-area:chip] @min-[620px]/connections:justify-start">
        {chips}
      </span>
      <span className="relative flex items-center gap-1 [grid-area:more]">
        {row.type === 'project' && (
          // The keyboard has the name itself, and the first line of the menu.
          <Link
            to={to}
            tabIndex={-1}
            aria-hidden="true"
            title={`Opens the page of ${row.title}`}
            className="p-1 text-muted hover:text-ink max-lg:hidden"
          >
            <OpenFullIcon size={14} />
          </Link>
        )}
        <RowMenu row={row} of={of} to={to} why={why} li={li} />
      </span>
      {row.type === 'task' && row.openBelow.total > 0 && (
        <OpenBelow row={row} to={to} clock={clock} />
      )}
    </li>
  )
}

/** The open tasks under a task, the soonest due first: what is left of it, and late, is in sight. */
function OpenBelow({
  row: { title, openBelow },
  to,
  clock,
}: {
  row: Extract<Connection, { type: 'task' }>
  to: string
  clock: Clock
}) {
  const relation = useRegistry().relationFor('task')
  const { total, items } = openBelow
  return (
    <ul
      aria-label={`Open in ${title}`}
      className="col-span-full mt-1 flex flex-col pr-9 pl-10 max-lg:pr-0"
    >
      {items.map((t) => {
        const due = dueOf(t, clock.today, clock.timeZone)
        return (
          <li
            key={t.id}
            data-open-below={t.id}
            className={`relative ${LAYER.raised} flex min-h-7 items-center gap-2 max-lg:min-h-11`}
          >
            <StatusMark status={t.status} size={14} />
            <OpensBeside
              thing={{ type: 'task', id: t.id }}
              to={relation.to(t.id)}
              className="line-clamp-2 min-w-0 flex-1 wrap-anywhere text-ui text-ink after:absolute after:inset-0 after:content-[''] hover:underline"
            >
              {t.title}
            </OpensBeside>
            {due && <DueChip due={due} />}
          </li>
        )
      })}
      {total > items.length && (
        <li className={`relative ${LAYER.raised} flex min-h-7 items-center max-lg:min-h-11`}>
          <Link to={to} className={`text-meta ${UNDERLINE} max-lg:tap`}>
            All {total} open
          </Link>
        </li>
      )}
    </ul>
  )
}

function RowMenu({
  row,
  of,
  to,
  why,
  li,
}: {
  row: Connection
  of: Subject
  to: string
  why: readonly string[]
  li: RefObject<HTMLLIElement | null>
}) {
  const phone = usePhone()
  const registry = useRegistry()
  const connect = useConnect()
  const disconnect = useDisconnect(of)
  const navigate = useNavigate()
  const { gate } = useSaveGate()
  const vias = viasOf(row)
  const isThrough = vias.length === row.reasons.length
  const works = row.reasons.some((r) => r.how === 'field' && r.field === 'works-at')
  const mentionedHere = row.reasons.some((r) => r.how === 'mentioned' && r.outgoing)
  const opens: Action[] = [
    { label: phone ? 'Open' : 'Open full page', icon: OpenPageIcon, to },
    ...vias.map((via) => ({
      label: `Open ${via.title}`,
      icon: OpenPageIcon,
      to: registry.relationFor(via.type).to(via.id),
    })),
    ...(mentionedHere
      ? [
          {
            label: 'Show where it is mentioned',
            icon: OpenPageIcon,
            run: () => showNotes(li.current),
          },
        ]
      : []),
    // On their own page the job is a value, with its own pencil.
    ...(works && row.type === 'person'
      ? [
          {
            label: 'Change the job…',
            icon: EditIcon,
            run: () => {
              const job: AskedJob = { person: row.id, organisation: of.id }
              void navigate(to, { state: { job } })
            },
          },
        ]
      : []),
    ...(isThrough
      ? []
      : [
          {
            label: row.reasons.some((r) => r.how === 'linked' && r.note)
              ? 'Change the reason…'
              : 'Add a reason…',
            icon: EditIcon,
            run: () => connect(of, { type: row.type, id: row.id, title: row.title }),
          },
        ]),
  ]
  return (
    <ActionMenu
      label={`More for ${row.title}`}
      about={{ mark: <ConnectionMark thing={row} />, title: row.title, says: why.join('\n') }}
      groups={[
        opens,
        row.canDisconnect
          ? [
              {
                label: 'Disconnect',
                icon: DisconnectIcon,
                run: gate(() => {
                  disconnect(row, focusAfterSaved(li.current))
                }),
              },
            ]
          : [],
      ]}
    />
  )
}

/** The notes of the page or the panel the row is in, where the mention is written. */
function showNotes(row: HTMLElement | null) {
  const notes = row
    ?.closest('[data-keeps-place], main')
    ?.querySelector<HTMLElement>('[data-thing-notes]')
  notes?.scrollIntoView({ block: 'center' })
  notes?.querySelector<HTMLElement>('[contenteditable], textarea')?.focus({ preventScroll: true })
}
