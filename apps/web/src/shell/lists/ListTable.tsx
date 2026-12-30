import { createContext, useContext, type ReactNode } from 'react'
import { BUTTON } from '../../platform/ui/buttonStyles'
import { LAYER } from '../../platform/ui/layers'
import { usePhone } from '../../platform/ui/phone'
import { TABLE_HEAD } from '../../platform/ui/tableHead'

/** A column's name, the class that shows it with its cells, and whether only a reader hears it. */
export type ListHead = readonly [name: string, shows?: string | undefined, unseen?: boolean]

/** Whether the groups are a table's, each row a `row` and each of its parts a `cell`. */
const InTable = createContext(false)

/**
 * An area's whole list in its frame, under its columns' names. It goes by its own width
 * (`@container/table`). The frame clips and does not scroll, so that a group's head can stay at the
 * top of the page on a phone. On a desk its rows are a table, by role: a grid's own display takes
 * the meaning from a `table` element. On a phone they are a list of cards.
 */
export function ListTable({
  label,
  cols,
  heads,
  above,
  rows,
  children,
}: {
  label: string
  /** The columns, as a grid's classes; a phone's rows are cards and have no heads. */
  cols?: string
  heads?: readonly ListHead[]
  /** What the rows lack, said over them. */
  above?: ReactNode
  /** The groups, once there are any. */
  rows?: ReactNode
  /** What stands in place of the rows, or after them. */
  children?: ReactNode
}) {
  const phone = usePhone()
  const table = heads !== undefined && !phone && Boolean(rows)
  const top = heads && (
    <div
      {...(table ? { role: 'row' } : { 'aria-hidden': true })}
      className={`grid h-8 items-center gap-x-3 px-3 max-lg:hidden ${TABLE_HEAD} ${cols ?? ''}`}
    >
      {heads.map(([name, shows, unseen], i) => (
        <span key={i} role={table ? 'columnheader' : undefined} className={shows}>
          {unseen ? <span className="sr-only">{name}</span> : name}
        </span>
      ))}
    </div>
  )
  return (
    <section
      aria-label={label}
      data-area-list
      className="@container/table min-w-0 overflow-clip rounded-container border border-line bg-panel"
    >
      {above}
      {table ? (
        <div role="table" aria-label={label}>
          {top}
          <InTable value={true}>{rows}</InTable>
        </div>
      ) : (
        <>
          {top}
          {rows}
        </>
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
  /** The rows: each a `row` in a table, an `li` out of one. */
  children: ReactNode
}) {
  const inTable = useContext(InTable)
  const rows = inTable ? (
    <div className="flex flex-col">{children}</div>
  ) : (
    <ul className="flex flex-col">{children}</ul>
  )
  if (head === undefined) return inTable ? <div role="rowgroup">{rows}</div> : rows
  // On a phone it stays under the page's small bar while its rows pass: the bar's height less main's
  // own 12 above, which a sticky offset starts from.
  const title = (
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
  )
  const between = '[&+&]:border-t [&+&]:border-line'
  if (inTable)
    return (
      <div role="rowgroup" aria-label={head} className={between}>
        <div role="row">
          <div role="cell">{title}</div>
        </div>
        {rows}
      </div>
    )
  return (
    <section aria-label={head} className={between}>
      {title}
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
