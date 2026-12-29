import { CHANNELS, partyKey, PARTY_ROLES, type PartyRole } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useId, useState } from 'react'
import { useComposing } from '../../../platform/keyboard/composition'
import { Segmented } from '../../../platform/ui/Segmented'
import {
  AwaitingIcon,
  CHANNEL_ICON,
  DirectionIcon,
  KIND_ICON,
  PLACE_ICON,
  type IconComponent,
} from '../../../platform/ui/icons'
import { FilterChip, FilterChoices, FilterPop } from '../../../shell/lists'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { partiesQuery } from '../api'
import { useFilters } from '../hooks/useFilters'
import {
  CHANNEL_NAME,
  DATE_DAYS,
  dateWords,
  filterChip,
  ROLE_NAME,
  type FilterName,
  type FilterPatch,
  type Filters,
  type ValueFilterName,
  VALUE_FILTERS,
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

/** How many threads wait for a reply, whatever the filters: said on that filter while it is off. */
export type AwaitingProp = { awaiting: number | undefined }

/** Awaiting reply, first of the filters: on or off, with how many wait. */
export function AwaitingChip({ awaiting }: AwaitingProp) {
  const { filters, change } = useFilters()
  return (
    <FilterChip
      icon={AwaitingIcon}
      count={awaiting}
      on={filters.awaiting === true}
      onToggle={() => change({ awaiting: filters.awaiting ? undefined : true })}
    >
      Awaiting reply
    </FilterChip>
  )
}

/** One filter with a value: its choices under it, and its × once it is on. */
export function ValueFilter({ name }: { name: ValueFilterName }) {
  const { filters, names, change } = useFilters()
  const chip = filterChip(name, filters, names)
  return (
    <FilterPop
      icon={FILTER_ICON[name]}
      name={chip.name}
      value={chip.value}
      onRemove={() => change({ [name]: undefined })}
      className={name === 'with' ? 'w-80' : 'w-64'}
    >
      {(close) => <FilterChoicesOf name={name} filters={filters} change={change} close={close} />}
    </FilterPop>
  )
}

/** The desk's filters over the threads, each a button of its own. */
export function FilterBar({ awaiting }: AwaitingProp) {
  return (
    <>
      <AwaitingChip awaiting={awaiting} />
      {VALUE_FILTERS.map((name) => (
        <ValueFilter key={name} name={name} />
      ))}
    </>
  )
}

type Change = (patch: FilterPatch) => void

/** What one filter offers, in its popover on a desk and its own list in a phone's sheet. */
export function FilterChoicesOf({
  name,
  filters,
  change,
  close,
}: {
  name: ValueFilterName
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
        <FilterChoices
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
        <FilterChoices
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
        <FilterChoices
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

function ProjectChoices({
  current,
  onPick,
}: {
  current: string | null
  onPick: (id: string | null) => void
}) {
  const projects = (useEveryProject().data ?? []).filter((p) => !p.archivedAt || p.id === current)
  return (
    <FilterChoices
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
