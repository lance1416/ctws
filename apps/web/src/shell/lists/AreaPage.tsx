import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { BUTTON, ICON_BUTTON, KEY_ON_INK } from '../../platform/ui/buttonStyles'
import { CloseIcon, NewIcon, PLACE_ICON } from '../../platform/ui/icons'
import { LAYER } from '../../platform/ui/layers'
import { PageHead } from '../../platform/ui/PageHead'
import { PhoneHead } from '../layout/PhoneHead'
import type { ListText } from './useListText'
import { resultWords } from './words'

/** An area's main button: "New person". On a phone only its +. */
export type AreaAction = {
  label: string
  /** The one in ink, with its keys. */
  keys?: string
} & ({ onPress: () => void; to?: undefined } | { to: string; onPress?: undefined })

/** The small bar's height on a phone, where a group's head stops. */
const BAR = { '--list-bar': 'calc(3rem + env(safe-area-inset-top))' } as CSSProperties

/**
 * An area's page, the same in each: the title with the total of all its things, a line of tools
 * (search, filters, sort), what they leave and the way back, then the whole list. On a phone the
 * same in one column, and a small bar with the total and the search once those are scrolled away.
 */
export function AreaPage({
  title,
  total,
  words,
  back,
  action,
  more,
  about,
  search,
  filters,
  sort,
  end,
  narrowed,
  children,
}: {
  title: string
  /** Every one there is, whatever the filters; undefined until it is known. */
  total: number | undefined
  /** What they are called: `['person', 'people']`. */
  words: readonly [one: string, many: string]
  /** Where a phone's Back goes, for an area without a tab. */
  back?: { to: string; label: string }
  action?: AreaAction | null | undefined
  /**
   * Other things the page does, before the main button. Drawn twice, for the phone's head and the
   * desk's: a ref or a hidden input goes outside.
   */
  more?: ReactNode
  /** A line under the title on what the list holds. */
  about?: ReactNode
  /** Left out while there is nothing to find; `wide` where its words need the room. */
  search?: (ListText & { label: string; wide?: boolean }) | undefined
  filters?: ReactNode
  sort?: ReactNode
  /** What acts on the whole list, at the end of the tools. */
  end?: ReactNode
  /**
   * Set while a search or a filter is on: how many it leaves, once known; `says` where that is not
   * "20 of 115 people".
   */
  narrowed: { shown: number | undefined; says?: string; onClear: () => void } | null
  children: ReactNode
}) {
  const page = useRef<HTMLDivElement>(null)
  const box = useRef<HTMLInputElement>(null)
  const tools = useRef<HTMLDivElement>(null)
  const away = useAway(tools)
  const count = total !== undefined && (
    <span data-total className="text-subject font-normal text-muted tabular-nums">
      {total.toLocaleString('en-US')}
    </span>
  )
  return (
    <div ref={page} style={BAR} className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-2.5">
        <PhoneHead
          title={title}
          total={count}
          {...(back && { back })}
          actions={
            <>
              {more}
              {action && <ActionButton action={action} phone />}
            </>
          }
        />
        <div className="flex items-center gap-3 max-lg:hidden">
          <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
            <PageHead>{title}</PageHead>
            {count}
          </div>
          {more}
          {action && <ActionButton action={action} />}
        </div>
        {about && <div className="-mt-1.5 text-ui text-muted">{about}</div>}
        {/* On a phone the filters are one line that moves sideways; the room above and below is a
        finger's. */}
        <div ref={tools} className="flex flex-wrap items-start gap-2 empty:-mt-2.5">
          {search && <SearchBox box={box} {...search} />}
          {(filters || sort) && (
            <div
              role="group"
              aria-label="Filters"
              className="flex min-w-0 flex-1 flex-wrap items-center gap-2 max-lg:-mx-4 max-lg:-my-1.5 max-lg:basis-full max-lg:flex-nowrap max-lg:overflow-x-auto max-lg:px-4 max-lg:py-1.5 max-lg:[scrollbar-width:none]"
            >
              {filters}
              {sort && <span className="flex shrink-0 lg:ml-auto">{sort}</span>}
            </div>
          )}
          {end}
        </div>
        {/* Always there, so that a reader hears what a search or a filter leaves. */}
        <div role="status" className="empty:-mt-2.5">
          {narrowed && (
            <p className="flex min-h-5 items-center gap-3 text-ui font-medium text-ink">
              {narrowed.shown !== undefined && total !== undefined && (
                <span>{narrowed.says ?? resultWords(narrowed.shown, total, ...words)}</span>
              )}
              {/* With nothing left the list says so, with the button. */}
              {narrowed.shown !== 0 && (
                <button
                  type="button"
                  onClick={narrowed.onClear}
                  className="rounded-control text-task-t hover:underline max-lg:ml-auto max-lg:tap"
                >
                  Clear filters
                </button>
              )}
            </p>
          )}
        </div>
      </div>
      {children}
      {away && (
        <div
          data-list-bar
          className={`fixed inset-x-0 top-(--frame-top) ${LAYER.raised} flex h-(--list-bar) items-center gap-2 border-b border-line bg-chrome pt-[env(safe-area-inset-top)] pr-2 pl-4 lg:hidden`}
        >
          <span className="text-row-head text-ink">{title}</span>
          <span className="flex-1 text-ui text-muted tabular-nums">
            {total?.toLocaleString('en-US')}
          </span>
          {search && (
            <button
              type="button"
              aria-label={search.label}
              onClick={() => {
                // Focus in the press itself, or a phone's keyboard stays down.
                box.current?.focus({ preventScroll: true })
                page.current?.closest('main')?.scrollTo({ top: 0 })
              }}
              className={ICON_BUTTON}
            >
              <PLACE_ICON.search size={18} aria-hidden="true" />
            </button>
          )}
        </div>
      )}
    </div>
  )
}

/** Whether an element has gone past the top of the window. */
function useAway(of: { current: HTMLElement | null }): boolean {
  const [away, setAway] = useState(false)
  useEffect(() => {
    if (!of.current || typeof IntersectionObserver === 'undefined') return
    const seen = new IntersectionObserver(([at]) => {
      if (at) setAway(!at.isIntersecting && at.boundingClientRect.bottom <= 0)
    })
    seen.observe(of.current)
    return () => seen.disconnect()
  }, [of])
  return away
}

function ActionButton({ action, phone = false }: { action: AreaAction; phone?: boolean }) {
  const look = phone
    ? { className: `${ICON_BUTTON} size-11`, 'aria-label': action.label }
    : { className: `${action.keys ? BUTTON.primary : BUTTON.secondary} shrink-0` }
  const says = phone ? (
    <NewIcon size={20} aria-hidden="true" />
  ) : (
    <>
      <NewIcon size={16} aria-hidden="true" />
      {action.label}
      {action.keys && <kbd className={KEY_ON_INK}>{action.keys}</kbd>}
    </>
  )
  return action.to !== undefined ? (
    <Link to={action.to} {...look}>
      {says}
    </Link>
  ) : (
    <button type="button" onClick={action.onPress} {...look}>
      {says}
    </button>
  )
}

/** The page's own search: what is typed narrows the list at once; × or Esc empties it. */
function SearchBox({
  box,
  label,
  wide = false,
  typed,
  type,
  settle,
}: ListText & { label: string; wide?: boolean; box: { current: HTMLInputElement | null } }) {
  return (
    <label
      data-field
      className={`flex h-7 ${wide ? 'w-60' : 'w-55'} shrink-0 items-center gap-2 rounded-control border border-line-strong bg-panel px-2 text-muted max-lg:h-11 max-lg:w-full max-lg:px-3`}
    >
      <PLACE_ICON.search size={14} aria-hidden="true" className="shrink-0" />
      <input
        ref={box}
        type="search"
        value={typed}
        onChange={(e) => type(e.target.value)}
        onBlur={settle}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && typed) {
            e.preventDefault()
            type('')
          }
        }}
        placeholder={label}
        aria-label={label}
        className="min-w-0 flex-1 bg-transparent text-ui text-ink placeholder:text-muted max-lg:text-row [&::-webkit-search-cancel-button]:hidden"
      />
      {typed && (
        <button
          type="button"
          onClick={() => {
            type('')
            box.current?.focus()
          }}
          aria-label="Clear the search"
          className="inline-grid size-6 shrink-0 place-items-center rounded-small text-muted hover:bg-hover max-lg:tap"
        >
          <CloseIcon size={12} aria-hidden="true" />
        </button>
      )}
    </label>
  )
}
