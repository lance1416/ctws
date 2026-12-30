import { keepPreviousData, useQuery } from '@tanstack/react-query'
import { useId, useRef, useState, type ReactNode } from 'react'
import { useComposing } from '../../../platform/keyboard/composition'
import { useDebouncedValue } from '../../../platform/time/useDebouncedValue'
import { boxed, label } from '../../../platform/ui/formStyles'
import { AlertIcon, KIND_ICON, NewIcon } from '../../../platform/ui/icons'
import { LAYER } from '../../../platform/ui/layers'
import { OneLine } from '../../../platform/ui/OneLine'
import { useUnder } from '../../../platform/ui/useUnder'
import { DayField } from '../../../shell/dates'
import { organisationSearchQuery } from '../api'
import { type Role, roleProblem } from '../logic/personForm'
import { Remove } from './Remove'

const OrganisationIcon = KIND_ICON.organisation

/** Where a role's box is, for what the form says of it. */
export const roleBox = (ids: string, role: Role, box: 'Organisation' | 'To') =>
  `${ids}-role-${role.key}-${box}`

/**
 * One role: where, as what, from when, to when or Now. In a form's table of them its boxes are the
 * columns; without `onRemove` it stands alone, each box under its name.
 */
export function RoleRow({
  ids,
  at,
  role,
  asked,
  fresh,
  today,
  onChange,
  onRemove,
}: {
  ids: string
  at: number
  role: Role
  /** Create or Save was pressed: what is wrong with it is said. */
  asked: boolean
  /** Just added: its organisation box takes the typing. */
  fresh: boolean
  today: string
  onChange: (patch: Partial<Role>) => void
  onRemove?: () => void
}) {
  const wrong = asked ? roleProblem(role) : null
  const why = (box: 'Organisation' | 'To') =>
    wrong?.box === box && (
      <p
        id={`${roleBox(ids, role, box)}-why`}
        role="alert"
        className="flex items-start gap-1 text-meta text-stop-t"
      >
        <AlertIcon size={12} aria-hidden="true" className="mt-0.5 shrink-0" />
        {wrong.why}
      </p>
    )
  return (
    // Where there is no room for columns each box has its name over it: where, as what, then from
    // and to on one line; its × at the top.
    <div
      className={
        onRemove
          ? 'contents @max-[640px]/jobs:relative @max-[640px]/jobs:grid @max-[640px]/jobs:grid-cols-2 @max-[640px]/jobs:items-start @max-[640px]/jobs:gap-2'
          : 'grid grid-cols-2 items-start gap-x-2 gap-y-3'
      }
    >
      <RoleBox label="Organisation" wide alone={!onRemove}>
        <OrganisationBox
          id={roleBox(ids, role, 'Organisation')}
          at={at}
          role={role}
          fresh={fresh}
          wrong={wrong?.box === 'Organisation'}
          onChange={onChange}
        />
        {why('Organisation')}
      </RoleBox>
      <RoleBox label="Role" wide alone={!onRemove}>
        <input
          aria-label={`Role ${at}`}
          value={role.title}
          onChange={(e) => onChange({ title: e.target.value })}
          className={`${boxed} w-full min-w-0`}
        />
      </RoleBox>
      <RoleBox label="From" alone={!onRemove}>
        <DayField
          mode="month"
          bare
          label={`Job ${at} from`}
          toward="past"
          value={role.from}
          today={today}
          onChange={(from) => onChange({ from })}
        />
      </RoleBox>
      <RoleBox label="To" alone={!onRemove}>
        {role.to === null ? (
          <button
            type="button"
            aria-label={`Job ${at} to: now. Set an end`}
            onClick={() => onChange({ to: today.slice(0, 7) })}
            className={`${boxed} flex w-full items-center text-left`}
          >
            <span className="inline-flex h-5.5 items-center rounded-control bg-go-bg px-2 text-meta font-medium text-go-t">
              Now
            </span>
          </button>
        ) : (
          // Emptied, it is Now again: the box says so when there is nothing in it.
          <DayField
            id={roleBox(ids, role, 'To')}
            mode="month"
            bare
            label={`Job ${at} to`}
            toward="past"
            placeholder="Now"
            value={role.to}
            today={today}
            onChange={(to) => onChange({ to })}
          />
        )}
        {why('To')}
      </RoleBox>
      {onRemove && (
        <span className="flex h-7.5 items-center @max-[640px]/jobs:absolute @max-[640px]/jobs:-top-4 @max-[640px]/jobs:right-0">
          <Remove what={`job ${at}`} onRemove={onRemove} />
        </span>
      )}
    </div>
  )
}

/** A role's box under its name; laid out in columns, the names stand once over them. */
function RoleBox({
  label: name,
  wide = false,
  alone,
  children,
}: {
  label: string
  /** The whole line, where there are no columns. */
  wide?: boolean
  /** It is the only role shown: laid out as where there are no columns. */
  alone: boolean
  children: ReactNode
}) {
  return (
    <div
      className={`flex min-w-0 flex-col gap-1 ${wide ? (alone ? 'col-span-2' : '@max-[640px]/jobs:col-span-2') : ''}`}
    >
      <span aria-hidden="true" className={`${label} ${alone ? '' : '@min-[640px]/jobs:hidden'}`}>
        {name}
      </span>
      {children}
    </div>
  )
}

/** An organisation for a role: one already known, picked from a search, or a new name to add. */
function OrganisationBox({
  id,
  at,
  role,
  fresh,
  wrong,
  onChange,
}: {
  id: string
  at: number
  role: Role
  fresh: boolean
  /** Said to be missing, under it. */
  wrong: boolean
  onChange: (patch: Partial<Role>) => void
}) {
  const [typing, setTyping] = useState(false)
  // One picked from the list is its tag until it is pressed to change it.
  const [changing, setChanging] = useState(false)
  const listId = useId()
  const asked = useDebouncedValue(role.organisationName.trim())
  const hits = useQuery({
    ...organisationSearchQuery(asked),
    enabled: typing && asked.length > 0,
    placeholderData: keepPreviousData,
  })
  const composing = useComposing()
  const [pointed, setPointed] = useState(0)
  const found = typing && asked ? (hits.data ?? []) : []
  const exact = found.some((o) => o.name.toLowerCase() === asked.toLowerCase())
  const open = typing && asked.length > 0 && (found.length > 0 || !exact)
  // The rows the arrows walk: those found, then adding the name as a new one.
  const rows = [...found, ...(exact ? [] : [null])]
  const active = Math.min(pointed, Math.max(rows.length - 1, 0))
  // Until the list has caught up with the words, Enter has nothing to choose yet.
  const behind = role.organisationName.trim() !== asked || hits.isFetching
  const choose = (o: (typeof rows)[number]) => {
    if (o) onChange({ organisationId: o.id, organisationName: o.name })
    setTyping(false)
    setChanging(false)
  }
  const input = useRef<HTMLInputElement>(null)
  const list = useUnder<HTMLUListElement>(input, open, { side: 'left', match: true })
  if (role.organisationId && !changing)
    return (
      <button
        type="button"
        aria-label={`Organisation of job ${at}: ${role.organisationName}. Change it`}
        onClick={() => setChanging(true)}
        className={`${boxed} flex w-full min-w-0 items-center text-left`}
      >
        <span className="inline-flex h-5.5 min-w-0 items-center gap-1 rounded-control bg-organisation-bg px-2 text-meta font-medium text-organisation-t">
          <OrganisationIcon size={12} aria-hidden="true" className="shrink-0" />
          <OneLine>{role.organisationName}</OneLine>
        </span>
      </button>
    )
  return (
    <div className="min-w-0">
      <input
        ref={input}
        id={id}
        aria-invalid={wrong || undefined}
        aria-describedby={wrong ? `${id}-why` : undefined}
        autoFocus={changing || fresh}
        aria-label={`Organisation of job ${at}`}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-activedescendant={open && rows.length > 0 ? `${listId}-${active}` : undefined}
        autoComplete="off"
        value={role.organisationName}
        onChange={(e) => {
          setTyping(true)
          setPointed(0)
          onChange({ organisationName: e.target.value, organisationId: null })
        }}
        {...composing.bind}
        onKeyDown={(e) => {
          if (composing.composingNow(e) || !open) return
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setPointed((active + 1) % rows.length)
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setPointed((active - 1 + rows.length) % rows.length)
          } else if (e.key === 'Enter' && !(e.ctrlKey || e.metaKey)) {
            // The list's Enter, never the form's.
            e.preventDefault()
            if (!behind) choose(rows[active] ?? null)
          } else if (e.key === 'Escape') {
            e.preventDefault()
            setTyping(false)
          }
        }}
        onBlur={() =>
          window.setTimeout(() => {
            setTyping(false)
            setChanging(false)
          }, 120)
        }
        className={`${boxed} w-full ${role.organisationId ? 'text-organisation-t' : ''}`}
      />
      {open && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          className={`fixed top-0 left-0 ${LAYER.menu} max-h-(--free) min-w-48 overflow-y-auto rounded-container bg-float py-1 shadow-float`}
        >
          {rows.map((o, i) => (
            <li
              key={o?.id ?? 'new'}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={i === active}
              // `onMouseDown`: a click comes after the blur, when the list is already closing.
              onMouseDown={(e) => {
                e.preventDefault()
                choose(o)
              }}
              onMouseMove={() => setPointed(i)}
              className={`flex cursor-pointer items-center gap-2 px-3 py-1.5 wrap-anywhere text-ui ${
                o ? 'text-ink' : 'text-muted'
              } ${i === active ? 'bg-select' : ''}`}
            >
              {o ? (
                <OrganisationIcon
                  size={14}
                  aria-hidden="true"
                  className="shrink-0 text-organisation"
                />
              ) : (
                <NewIcon size={14} aria-hidden="true" className="shrink-0" />
              )}
              <span className="line-clamp-2 min-w-0 wrap-anywhere">
                {o ? o.name : `Add “${asked}” as a new organisation`}
              </span>
            </li>
          ))}
        </ul>
      )}
    </div>
  )
}
