import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { isUnread } from '../../platform/http/gone'
import { BlockFailed, SkeletonRows } from '../../platform/ui/Block'

/** One of a day's counts opened in place: which they are, or that they did not load. */
export function DayThings({
  what,
  query,
  children,
}: {
  /** What did not load: "messages". */
  what: string
  query: { data: unknown; error: unknown; isPending: boolean; refetch: () => unknown }
  children: ReactNode
}) {
  if (isUnread(query)) return <BlockFailed what={what} onRetry={() => void query.refetch()} />
  if (query.isPending) return <SkeletonRows rows={1} />
  return <ul className="divide-y divide-line border-t border-line">{children}</ul>
}

/** One of them: its mark, its name over a quieter line, and its time; it opens its page. */
export function DayThing({
  to,
  lead,
  title,
  under,
  time,
}: {
  to: string
  lead: ReactNode
  title: string
  under?: ReactNode
  time?: string
}) {
  return (
    <li>
      <Link
        to={to}
        className="flex min-h-11 items-center gap-2.5 py-1.5 pr-3.5 pl-9 text-ui text-ink hover:bg-hover"
      >
        {lead}
        <span className="flex min-w-0 flex-1 flex-col">
          <span title={title} className="truncate max-lg:text-row">
            {title}
          </span>
          {under && (
            <span className="flex min-w-0 items-baseline gap-1 text-meta text-muted">{under}</span>
          )}
        </span>
        {time && <span className="shrink-0 font-mono text-meta text-muted">{time}</span>}
      </Link>
    </li>
  )
}
