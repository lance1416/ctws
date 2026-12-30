import { useState } from 'react'
import { useLocation } from 'react-router-dom'
import { CloseIcon, PLACE_ICON } from '../../platform/ui/icons'
import { placeOf } from './places'

/** A sidebar long enough to need it gets the box: past this many rows. */
const FILTER_FROM = 8

/** Whether a name holds what was typed, as the sidebar filters: case and spaces aside. */
export const matches = (name: string, typed: string) =>
  name.toLocaleLowerCase().includes(typed.trim().toLocaleLowerCase())

/**
 * What a sidebar's own box is given. An area's page has the whole list and its own search, so the
 * sidebar has no box there, nor is it narrowed by a word left in one: opening a thing brings an
 * empty box back. A sidebar of other things than its page lists keeps its box: `ofPage` false.
 */
export function useSidebarFilter({ ofPage = true } = {}) {
  const { pathname } = useLocation()
  const [typed, setTyped] = useState('')
  const isOnList = ofPage && placeOf(pathname)?.to === pathname.replace(/\/$/, '')
  if (isOnList && typed) setTyped('')
  return {
    typed: isOnList ? '' : typed,
    setTyped,
    /** Whether the box is there, over a list of `count`. */
    isOffered: (count: number) => !isOnList && (count > FILTER_FROM || typed !== ''),
  }
}

/**
 * The box at the top of a long sidebar: what is typed narrows the list to the names that hold it;
 * × or Esc empties it.
 */
export function SidebarFilter({
  what,
  words = 'Filter',
  value,
  onChange,
}: {
  /** The list's kind, for the box's name: "projects". */
  what: string
  /** What the empty box says; the kind too, where the page beside it has a box of its own. */
  words?: string
  value: string
  onChange: (next: string) => void
}) {
  return (
    <label
      data-field
      // 44 high where a finger presses it (the phone's notes list).
      className="mx-1.5 mb-1.5 flex h-7.5 shrink-0 items-center max-lg:h-11 gap-2 rounded-control border border-line bg-panel px-2 text-muted"
    >
      <PLACE_ICON.search size={14} aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && value) {
            e.preventDefault()
            onChange('')
          }
        }}
        placeholder={words}
        aria-label={`Filter ${what}`}
        className="min-w-0 flex-1 bg-transparent text-ui text-ink placeholder:text-muted [&::-webkit-search-cancel-button]:hidden"
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Clear the filter"
          className="inline-grid size-5 place-items-center rounded-control text-muted hover:bg-hover"
        >
          <CloseIcon size={12} aria-hidden="true" />
        </button>
      )}
    </label>
  )
}

/** The list filtered to nothing: what was typed, and the way back. */
export function FilteredEmpty({ typed, onClear }: { typed: string; onClear: () => void }) {
  return (
    <div className="flex flex-col items-start gap-1 px-3.5 py-2 text-ui">
      <p className="text-muted">Nothing matches “{typed.trim()}”.</p>
      <button type="button" onClick={onClear} className="text-meta text-ink hover:underline">
        Clear the filter
      </button>
    </div>
  )
}
