import type { ReactNode } from 'react'

/** A profile's facts, their names in a column just wide enough for them. */
export const FACTS = 'grid grid-cols-[4.5rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-ui'

export function Fact({ name, children }: { name: string; children: ReactNode }) {
  return (
    <div className="contents">
      {/* Meta's own line, centred on the value's first by its box (h-5 is that line). A long
          name of its own (a channel's label) is cut short with its whole in the title. */}
      <dt title={name} className="h-5 truncate text-meta leading-5 text-muted">
        {name}
      </dt>
      <dd className="flex min-w-0 flex-col gap-1.5 text-ink">{children}</dd>
    </div>
  )
}
