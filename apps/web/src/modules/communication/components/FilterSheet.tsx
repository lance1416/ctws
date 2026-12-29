import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { BackIcon, FilterIcon, ForwardIcon } from '../../../platform/ui/icons'
import { useAccountToday } from '../../../shell/auth'
import { threadsQuery } from '../api'
import { useFilters } from '../hooks/useFilters'
import {
  filterChip,
  filtersQuery,
  type FilterPatch,
  type Filters,
  type ValueFilterName,
  VALUE_FILTERS,
} from '../logic/filters'
import {
  AwaitingChip,
  FILTER_ICON,
  FilterChoicesOf,
  ValueFilter,
  type AwaitingProp,
} from './FilterBar'

/**
 * A phone's filters: Awaiting reply, each other filter that is on, and Filter, which opens them
 * all.
 */
export function FilterPhone({ awaiting }: AwaitingProp) {
  const { filters, set, text } = useFilters()
  const [open, setOpen] = useState(false)
  return (
    <>
      <AwaitingChip awaiting={awaiting} />
      {VALUE_FILTERS.map(
        (name) => filters[name] !== undefined && <ValueFilter key={name} name={name} />,
      )}
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-control border border-line-strong px-2.5 text-meta font-medium whitespace-nowrap text-muted max-lg:tap"
      >
        <FilterIcon size={14} aria-hidden="true" />
        Filter
      </button>
      {open && (
        <FilterSheet from={filters} text={text.text} onClose={() => setOpen(false)} onShow={set} />
      )}
    </>
  )
}

/**
 * The sheet: a row for each filter with its value, each opening its own list. Nothing changes until Show, which counts what the filters give before they apply.
 */
function FilterSheet({
  from,
  text,
  onClose,
  onShow,
}: {
  from: Filters
  /** The page's search, which the count goes by too. */
  text: string
  onClose: () => void
  onShow: (f: Filters) => void
}) {
  const { names } = useFilters()
  const today = useAccountToday()
  const [draft, setDraft] = useState<Filters>(from)
  const [inside, setInside] = useState<ValueFilterName | null>(null)
  const count = useQuery(
    threadsQuery({ ...filtersQuery(draft, today), ...(text ? { q: text } : {}) }, false, 1),
  )
  const change = (patch: FilterPatch) =>
    setDraft((was) => {
      const next = { ...was, ...patch } as Record<string, unknown>
      for (const k of Object.keys(next)) if (next[k] === undefined) delete next[k]
      if (!next.with) delete next.as
      return next as Filters
    })
  const total = count.data?.total
  if (inside) {
    const { name } = filterChip(inside, draft, names)
    return (
      <BottomSheet title={name} onClose={onClose} head={false}>
        <div className="flex items-center gap-2 border-b border-line px-2 py-1">
          <button
            type="button"
            onClick={() => setInside(null)}
            className="inline-flex min-h-11 items-center gap-1 px-2 text-ui text-task-t"
          >
            <BackIcon size={16} aria-hidden="true" />
            Filter
          </button>
          <h2 className="flex-1 text-center text-ui font-medium text-ink">{name}</h2>
          <span className="w-20" />
        </div>
        <FilterChoicesOf
          name={inside}
          filters={draft}
          change={change}
          close={() => setInside(null)}
        />
      </BottomSheet>
    )
  }
  return (
    <BottomSheet title="Filter" onClose={onClose} head={false}>
      <div className="flex items-center px-4 py-2">
        <h2 className="flex-1 text-head text-ink">Filter</h2>
        <button
          type="button"
          onClick={() => setDraft(draft.awaiting ? { awaiting: true } : {})}
          className="min-h-11 px-2 text-ui text-task-t"
        >
          Clear
        </button>
      </div>
      <ul className="border-t border-line">
        {VALUE_FILTERS.map((name) => {
          const Icon = FILTER_ICON[name]
          const { name: called, value } = filterChip(name, draft, names)
          return (
            <li key={name} className="border-b border-line">
              <button
                type="button"
                onClick={() => setInside(name)}
                className="flex min-h-12.5 w-full items-center gap-3 px-4 text-left"
              >
                <Icon size={16} aria-hidden="true" className="text-muted" />
                <span className="flex-1 text-ui text-ink">{called}</span>
                <span className={`truncate text-ui ${value ? 'text-ink' : 'text-muted'}`}>
                  {value ?? (name === 'date' ? 'Any time' : 'Any')}
                </span>
                <ForwardIcon size={14} aria-hidden="true" className="text-muted" />
              </button>
            </li>
          )
        })}
      </ul>
      <div className="px-4 py-3">
        <button
          type="button"
          onClick={() => {
            onShow(draft)
            onClose()
          }}
          className={`${BUTTON.primary} w-full justify-center`}
        >
          {total === undefined
            ? 'Show threads'
            : total === 1
              ? 'Show 1 thread'
              : `Show ${total} threads`}
        </button>
      </div>
    </BottomSheet>
  )
}
