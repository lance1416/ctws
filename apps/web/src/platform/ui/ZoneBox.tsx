import { useId, useRef } from 'react'
import { useComposing } from '../keyboard/composition'
import { boxed } from './formStyles'
import { LAYER } from './layers'
import { MoreOffers } from './MoreOffers'
import { useUnder } from './useUnder'

/** Every zone the browser knows, for one typed by hand. */
const ZONES = Intl.supportedValuesOf('timeZone')

/** The most offered at once. */
const OFFERED = 12

/** The zones whose names hold the words typed, a space read as `_`. */
const zonesMatching = (words: string) => {
  const asked = words.trim().toLowerCase().replace(/ /g, '_')
  return asked ? ZONES.filter((z) => z.toLowerCase().includes(asked)) : []
}

/**
 * What typed words choose: null (from the city) when there are none, the zone they name, else the
 * first they match; undefined when they match none, which changes nothing.
 */
export function zoneFrom(words: string): string | null | undefined {
  const asked = words.trim().toLowerCase().replace(/ /g, '_')
  if (!asked) return null
  return ZONES.find((z) => z.toLowerCase() === asked) ?? zonesMatching(words)[0]
}

/** A zone typed and picked from the browser's list, the names in mono as zones are written. */
export function ZoneBox({
  zone,
  typed,
  onType,
  onZone,
  onLeave,
  onCancel,
  placeholder,
}: {
  zone: string | null
  placeholder: string
  /** Esc: leave the zone as it was. */
  onCancel?: () => void
  typed: string
  onType: (words: string) => void
  onZone: (zone: string | null) => void
  onLeave: () => void
}) {
  const composing = useComposing()
  const listId = useId()
  const fitting = zonesMatching(typed)
  const found = fitting.slice(0, OFFERED)
  const input = useRef<HTMLInputElement>(null)
  const list = useUnder<HTMLUListElement>(input, found.length > 0, { side: 'left', match: true })
  return (
    <div className="min-w-0">
      <input
        ref={input}
        aria-label="Time zone"
        role="combobox"
        aria-expanded={found.length > 0}
        aria-controls={listId}
        autoComplete="off"
        autoFocus
        placeholder={placeholder}
        value={typed}
        onChange={(e) => onType(e.target.value)}
        onBlur={onLeave}
        {...composing.bind}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && onCancel) {
            e.preventDefault()
            onCancel()
            return
          }
          if (e.key !== 'Enter' || e.ctrlKey || e.metaKey || composing.composingNow(e)) return
          e.preventDefault()
          onLeave()
        }}
        className={`${boxed} w-full font-mono placeholder:font-sans`}
      />
      {found.length > 0 && (
        <ul
          ref={list}
          id={listId}
          role="listbox"
          className={`fixed top-0 left-0 ${LAYER.menu} max-h-(--free) overflow-y-auto rounded-container bg-float py-1 shadow-float`}
        >
          {found.map((z) => (
            <li key={z} role="option" aria-selected={z === zone}>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault()
                  onZone(z)
                }}
                className="block w-full truncate px-3 py-1.5 text-left font-mono text-ui text-ink hover:bg-hover"
              >
                {z}
              </button>
            </li>
          ))}
          <MoreOffers more={fitting.length - found.length} />
        </ul>
      )}
    </div>
  )
}
