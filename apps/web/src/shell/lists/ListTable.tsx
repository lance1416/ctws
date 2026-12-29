import type { ReactNode } from 'react'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { LAYER } from '../../platform/ui/layers'
import { TABLE_HEAD } from '../../platform/ui/tableHead'

/**
 * An area's whole list in its frame, under its columns' names. It goes by its own width
 * (`@container/table`). The frame clips and does not scroll, so that a group's head can stay at the
 * top of the page on a phone.
 */
export function ListTable({
  label,
  cols,
  heads,
  children,
}: {
  label: string
  /** The columns, as a grid's classes; a phone's rows are cards and have no heads. */
  cols?: string
  heads?: readonly (readonly [name: string, shows?: string])[]
  children: ReactNode
}) {
  return (
    <section
      aria-label={label}
      className="@container/table min-w-0 overflow-clip rounded-container border border-line bg-panel"
    >
      {heads && (
        <div
          aria-hidden="true"
          className={`grid h-8 items-center gap-x-3 px-3 max-lg:hidden ${TABLE_HEAD} ${cols ?? ''}`}
        >
          {heads.map(([name, shows], i) => (
            <span key={i} className={shows}>
              {name}
            </span>
          ))}
        </div>
      )}
      {children}
    </section>
  )
}

/** Rows under one head: a letter, or a month with its number. Without a head, only the rows. */
export function ListGroup({
  head,
  count,
  children,
}: {
  head?: string | undefined
  count?: number | undefined
  /** The rows, each an `li`. */
  children: ReactNode
}) {
  const rows = <ul className="flex flex-col">{children}</ul>
  if (head === undefined) return rows
  return (
    <section aria-label={head} className="border-t border-line first-of-type:border-t-0">
      {/* On a phone it stays under the page's small bar while its rows pass: the bar's height less
        main's own 12 above, which a sticky offset starts from. */}
      <h2
        className={`flex h-7 items-center gap-2 border-b border-line bg-band px-3 text-head text-ink max-lg:sticky max-lg:top-[calc(var(--list-bar)-0.75rem)] ${LAYER.raised}`}
      >
        {head}
        {count !== undefined && (
          <span data-count className="font-normal text-muted tabular-nums">
            {count.toLocaleString('en-US')}
          </span>
        )}
      </h2>
      {rows}
    </section>
  )
}

/** The search or the filters leave nothing: what was asked for, and the way back to all of it. */
export function NoneFound({ children, onClear }: { children: string; onClear: () => void }) {
  return (
    <div className="flex flex-col items-start gap-3 px-4 py-4">
      <p className="text-ui break-words text-ink">{children}</p>
      <button type="button" onClick={onClear} className={BUTTON.secondary}>
        Clear filters
      </button>
    </div>
  )
}
