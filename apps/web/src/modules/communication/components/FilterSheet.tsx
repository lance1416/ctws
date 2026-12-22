import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { BUTTON, CHOSEN } from '../../../platform/ui/buttonStyles'
import { BackIcon, CloseIcon, FilterIcon, ForwardIcon } from '../../../platform/ui/icons'
import { useAccountToday } from '../../../shell/auth'
import { threadsQuery } from '../api'
import { useFilters } from '../hooks/useFilters'
import {
  activeCount,
  filterChip,
  FILTER_NAMES,
  filtersQuery,
  type FilterName,
  type FilterPatch,
  type Filters,
} from '../logic/filters'
import { FILTER_ICON, FilterChoices } from './FilterBar'

const PILL =
  'inline-flex h-8 min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-3 text-ui whitespace-nowrap'

/**
 * A phone's filters: one Filter pill, dark with the count once any is on, and after it each
 * filter on as a pill with its ×, on one line that scrolls sideways.
 */
export function FilterPhone() {
  const { filters, names, change, set } = useFilters()
  const [open, setOpen] = useState(false)
  const n = activeCount(filters)
  return (
    <div className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none]">
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`${PILL} ${n > 0 ? `border-ink ${CHOSEN}` : 'border-line-strong text-ink'}`}
      >
        <FilterIcon size={16} aria-hidden="true" />
        Filter
        {n > 0 && (
          <span className="inline-grid size-5 place-items-center rounded-full bg-on-ink text-meta text-ink">
            {n}
          </span>
        )}
      </button>
      {FILTER_NAMES.map((name) => {
        const { name: called, value } = filterChip(name, filters, names)
        if (value === null) return null
        return (
          <span key={name} className={`${PILL} border-line-strong pr-1.5 text-ink`}>
            {value}
            <button
              type="button"
              aria-label={`Remove the ${called} filter`}
              onClick={() => change({ [name]: undefined })}
              className="inline-grid size-8 place-items-center rounded-full text-muted"
            >
              <CloseIcon size={14} aria-hidden="true" />
            </button>
          </span>
        )
      })}
      {open && <FilterSheet from={filters} onClose={() => setOpen(false)} onShow={set} />}
    </div>
  )
}

/**
 * The sheet: a row for each filter with its value, each opening its own list; Awaiting reply is
 * a switch. Nothing changes until Show, which counts what the filters give before they apply.
 */
function FilterSheet({
  from,
  onClose,
  onShow,
}: {
  from: Filters
  onClose: () => void
  onShow: (f: Filters) => void
}) {
  const { names } = useFilters()
  const today = useAccountToday()
  const [draft, setDraft] = useState<Filters>(from)
  const [inside, setInside] = useState<Exclude<FilterName, 'awaiting'> | null>(null)
  const count = useQuery(threadsQuery(filtersQuery(draft, today), false, 1))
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
        <FilterChoices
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
          onClick={() => setDraft({})}
          className="min-h-11 px-2 text-ui text-task-t"
        >
          Clear
        </button>
      </div>
      <ul className="border-t border-line">
        {FILTER_NAMES.map((name) => {
          const Icon = FILTER_ICON[name]
          const { name: called, value } = filterChip(name, draft, names)
          if (name === 'awaiting')
            return (
              <li key={name} className="border-b border-line">
                <label className="flex min-h-12.5 items-center gap-3 px-4">
                  <Icon size={16} aria-hidden="true" className="text-muted" />
                  <span className="flex-1 text-ui text-ink">Awaiting reply only</span>
                  <input
                    type="checkbox"
                    role="switch"
                    checked={draft.awaiting === true}
                    onChange={(e) => change({ awaiting: e.target.checked ? true : undefined })}
                    className="relative h-6 w-11 shrink-0 cursor-pointer appearance-none rounded-full bg-line-strong transition-colors before:absolute before:top-0.5 before:left-0.5 before:size-5 before:rounded-full before:bg-panel before:transition-transform checked:bg-ink checked:before:translate-x-5"
                  />
                </label>
              </li>
            )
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
