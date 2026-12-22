import { CHANNELS, partyKey, PARTY_ROLES, type PartyRole } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useId, useRef, useState, type ReactNode } from 'react'
import { useComposing } from '../../../platform/keyboard/composition'
import { Segmented } from '../../../platform/ui/Segmented'
import {
  AwaitingIcon,
  CHANNEL_ICON,
  CloseIcon,
  DirectionIcon,
  FilterIcon,
  KIND_ICON,
  PLACE_ICON,
  type IconComponent,
} from '../../../platform/ui/icons'
import { MENU_ITEM } from '../../../platform/ui/menuSurface'
import { LAYER } from '../../../platform/ui/layers'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { partiesQuery } from '../api'
import { useFilters } from '../hooks/useFilters'
import {
  CHANNEL_NAME,
  DATE_DAYS,
  dateWords,
  filterChip,
  FILTER_NAMES,
  ROLE_NAME,
  type FilterName,
  type FilterPatch,
  type Filters,
} from '../logic/filters'
import { partyName, PartyMark, partyLine } from './Parties'

export const FILTER_ICON: Record<FilterName, IconComponent> = {
  with: KIND_ICON.person,
  channel: CHANNEL_ICON.email,
  direction: DirectionIcon,
  project: KIND_ICON.project,
  date: PLACE_ICON.calendar,
  awaiting: AwaitingIcon,
}

const CHIP =
  'inline-flex h-7 max-lg:min-h-11 items-center gap-1.5 rounded-control border px-2 text-meta whitespace-nowrap'
const OFF = `${CHIP} border-dashed border-line-strong text-muted hover:bg-hover hover:text-ink`
const ON = `${CHIP} border-line-strong bg-panel text-muted`

/**
 * The filter bar over the threads: a button for each filter, dashed until it is on; on, it says
 * its value and takes an × that turns it off. Clear and the count follow once one is on.
 */
export function FilterBar({ total }: { total: number | null }) {
  const { filters, names, change, clear } = useFilters()
  const on = FILTER_NAMES.some((n) => filters[n] !== undefined)
  return (
    <div role="group" aria-label="Filters" className="flex flex-wrap items-center gap-1.5">
      <FilterIcon size={16} aria-hidden="true" className="mr-1 text-muted" />
      {FILTER_NAMES.map((name) => {
        const chip = filterChip(name, filters, names)
        const Icon = FILTER_ICON[name]
        if (name === 'awaiting')
          return (
            <button
              key={name}
              type="button"
              aria-pressed={filters.awaiting === true}
              onClick={() => change({ awaiting: filters.awaiting ? undefined : true })}
              className={filters.awaiting ? `${ON} text-ink` : OFF}
            >
              <Icon size={12} aria-hidden="true" />
              Awaiting reply
            </button>
          )
        return (
          <Pop
            key={name}
            name={chip.name}
            button={(open, toggle) =>
              chip.value === null ? (
                <button
                  type="button"
                  aria-expanded={open}
                  aria-haspopup="dialog"
                  onClick={toggle}
                  className={`${OFF} ${open ? 'border-solid border-task text-ink' : ''}`}
                >
                  <Icon size={12} aria-hidden="true" />
                  {chip.name}
                </button>
              ) : (
                <span className={ON}>
                  <button
                    type="button"
                    aria-expanded={open}
                    aria-haspopup="dialog"
                    onClick={toggle}
                    className="inline-flex items-center gap-1.5"
                  >
                    <Icon size={12} aria-hidden="true" />
                    {chip.name}
                    <span className="font-medium text-ink">{chip.value}</span>
                  </button>
                  <button
                    type="button"
                    aria-label={`Remove the ${chip.name} filter`}
                    onClick={() => change({ [name]: undefined })}
                    className="-mr-1 inline-grid size-5 place-items-center rounded-small hover:bg-hover hover:text-ink"
                  >
                    <CloseIcon size={12} aria-hidden="true" />
                  </button>
                </span>
              )
            }
          >
            {(close) => (
              <FilterChoices name={name} filters={filters} change={change} close={close} />
            )}
          </Pop>
        )
      })}
      {on && (
        <button
          type="button"
          onClick={clear}
          className="h-7 rounded-control px-1.5 text-meta text-task-t hover:bg-hover"
        >
          Clear
        </button>
      )}
      {on && total !== null && (
        <span className="ml-auto font-mono text-meta text-muted tabular-nums">
          {total === 1 ? '1 thread' : `${total} threads`}
        </span>
      )}
    </div>
  )
}

/** A filter's button and what it opens under it; a press outside or Esc closes it. */
function Pop({
  name,
  button,
  children,
}: {
  name: string
  button: (open: boolean, toggle: () => void) => ReactNode
  children: (close: () => void) => ReactNode
}) {
  const [open, setOpen] = useState(false)
  const box = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  const close = () => {
    setOpen(false)
    box.current?.querySelector('button')?.focus()
  }
  return (
    <span
      ref={box}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault()
          e.stopPropagation()
          close()
        }
      }}
    >
      {button(open, () => setOpen(!open))}
      {open && (
        <div
          role="dialog"
          aria-label={`Filter by ${name.toLocaleLowerCase()}`}
          className={`absolute top-full left-0 ${LAYER.menu} mt-1 w-80 overflow-hidden rounded-container bg-float shadow-float`}
        >
          {children(close)}
        </div>
      )}
    </span>
  )
}

type Change = (patch: FilterPatch) => void

/** What one filter offers, in its popover on a desk and its own list in a phone's sheet. */
export function FilterChoices({
  name,
  filters,
  change,
  close,
}: {
  name: Exclude<FilterName, 'awaiting'>
  filters: Filters
  change: Change
  close: () => void
}) {
  const pick = (patch: FilterPatch) => {
    change(patch)
    close()
  }
  switch (name) {
    case 'with':
      return <WithChoices filters={filters} change={change} close={close} />
    case 'channel':
      return (
        <Choices
          current={filters.channel ?? null}
          choices={CHANNELS.map((c) => ({
            value: c,
            label: CHANNEL_NAME[c],
            icon: CHANNEL_ICON[c],
          }))}
          onPick={(channel) => pick({ channel: channel ?? undefined })}
        />
      )
    case 'direction':
      return (
        <Choices
          current={filters.direction ?? null}
          choices={[
            { value: 'sent' as const, label: 'Sent' },
            { value: 'received' as const, label: 'Received' },
          ]}
          onPick={(direction) => pick({ direction: direction ?? undefined })}
        />
      )
    case 'date':
      return (
        <Choices
          current={filters.date ?? null}
          choices={DATE_DAYS.map((d) => ({ value: d, label: dateWords(d) }))}
          onPick={(date) => pick({ date: date ?? undefined })}
        />
      )
    case 'project':
      return (
        <ProjectChoices
          current={filters.project ?? null}
          onPick={(project) => pick({ project: project ?? undefined })}
        />
      )
  }
}

/** A list of values, the current one ticked; picking it again turns the filter off. */
function Choices<T extends string | number>({
  current,
  choices,
  onPick,
}: {
  current: T | null
  choices: readonly { value: T; label: string; icon?: IconComponent; mark?: ReactNode }[]
  onPick: (value: T | null) => void
}) {
  return (
    <ul role="listbox" aria-label="Choices" className="max-h-80 overflow-y-auto p-1">
      {choices.map(({ value, label, icon: Icon, mark }) => (
        <li key={String(value)} role="none">
          <button
            type="button"
            role="option"
            aria-selected={value === current}
            onClick={() => onPick(value === current ? null : value)}
            className={`${MENU_ITEM} w-full hover:bg-hover aria-selected:bg-select aria-selected:font-medium`}
          >
            {Icon && <Icon size={14} aria-hidden="true" className="text-muted" />}
            {mark}
            <span className="truncate">{label}</span>
          </button>
        </li>
      ))}
    </ul>
  )
}

function ProjectChoices({
  current,
  onPick,
}: {
  current: string | null
  onPick: (id: string | null) => void
}) {
  const projects = (useEveryProject().data ?? []).filter((p) => !p.archivedAt || p.id === current)
  return (
    <Choices
      current={current}
      choices={projects.map((p) => ({
        value: p.id as string,
        label: p.name,
        mark: <ProjectSquare project={p} />,
      }))}
      onPick={onPick}
    />
  )
}

/**
 * With: people, organisations and addresses found by typing, each with the number of threads
 * they are in; and As, which narrows to one role. Any matches every role, Bcc included.
 */
function WithChoices({
  filters,
  change,
  close,
}: {
  filters: Filters
  change: Change
  close: () => void
}) {
  const [typed, setTyped] = useState('')
  const [at, setAt] = useState(0)
  const composing = useComposing()
  const listId = useId()
  const parties = useQuery(partiesQuery(typed.trim())).data ?? []
  const active = Math.min(at, Math.max(parties.length - 1, 0))
  const choose = (key: string) => {
    change({ with: key })
    close()
  }
  return (
    <div className="flex flex-col">
      <label className="flex h-10 items-center gap-2 border-b border-line px-3">
        <PLACE_ICON.search size={14} aria-hidden="true" className="shrink-0 text-muted" />
        <input
          autoFocus
          role="combobox"
          aria-label="Find a person or an organisation"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={parties.length > 0 ? `${listId}-${active}` : undefined}
          value={typed}
          placeholder="Find a person or an organisation"
          onChange={(e) => {
            setTyped(e.target.value)
            setAt(0)
          }}
          {...composing.bind}
          onKeyDown={(e) => {
            if (composing.composingNow(e)) return
            if (e.key === 'ArrowDown' && parties.length > 0) {
              e.preventDefault()
              setAt((active + 1) % parties.length)
            } else if (e.key === 'ArrowUp' && parties.length > 0) {
              e.preventDefault()
              setAt((active - 1 + parties.length) % parties.length)
            } else if (e.key === 'Enter' && parties[active]) {
              e.preventDefault()
              choose(partyKey(parties[active].party))
            }
          }}
          data-bare
          className="h-full min-w-0 flex-1 bg-transparent text-ui text-ink placeholder:text-muted"
        />
      </label>
      <ul
        id={listId}
        role="listbox"
        aria-label="People and organisations"
        className="max-h-64 overflow-y-auto p-1"
      >
        {parties.map(({ party, threads }, i) => {
          const key = partyKey(party)
          const line = partyLine(party)
          return (
            <li
              key={key}
              id={`${listId}-${i}`}
              role="option"
              aria-selected={key === filters.with}
              onMouseDown={(e) => e.preventDefault()}
              onMouseEnter={() => setAt(i)}
              onClick={() => choose(key)}
              className={`flex min-h-11 cursor-pointer items-center gap-2.5 rounded-control px-2 py-1 ${
                i === active ? 'bg-hover' : ''
              }`}
            >
              <PartyMark party={party} />
              <span className="flex min-w-0 flex-1 flex-col">
                <span
                  className={`truncate text-ui text-ink ${party.type === 'address' ? 'font-mono' : ''}`}
                >
                  {partyName(party)}
                </span>
                {line && <span className="truncate text-meta text-muted">{line}</span>}
              </span>
              <span className="font-mono text-meta text-muted tabular-nums">{threads}</span>
            </li>
          )
        })}
      </ul>
      <div className="flex flex-col gap-1.5 border-t border-line px-3 py-2.5">
        <span className="text-overline text-muted uppercase">As</span>
        <Segmented
          picks
          label="As"
          current={filters.as ?? 'any'}
          segments={[
            { id: 'any', label: 'Any' },
            ...PARTY_ROLES.map((r) => ({
              id: r,
              label: ROLE_NAME[r],
              ...(filters.with ? {} : { unavailable: 'Choose someone first' }),
            })),
          ]}
          onPick={(id) => change({ as: id === 'any' ? undefined : (id as PartyRole) })}
        />
      </div>
    </div>
  )
}
