import { useState } from 'react'
import { Block, BlockFailed, SkeletonRows } from '../../../../platform/ui/Block'
import { CollapseIcon, ExpandIcon, InTouchIcon } from '../../../../platform/ui/icons'
import type { WeekCount } from '../../../../shell/contract'
import { useAlsoThisWeek } from '../../../../shell/review'

/** What else the day held, counted; each count opens its list in place, and closes it again. */
export function AlsoThatDay({ day, isToday }: { day: string; isToday: boolean }) {
  const also = useAlsoThisWeek({ from: day, to: day })
  const rows = also.rows?.flatMap((r) => (r.day && r.count > 0 ? [{ ...r, day: r.day }] : []))
  if (rows?.length === 0) return null
  return (
    <Block
      badge={{ icon: InTouchIcon, tint: 'bg-hover text-muted' }}
      title={isToday ? 'Also today' : 'Also that day'}
      className="max-lg:rounded-phone"
    >
      {rows ? (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <Counted key={r.key} row={r} on={day} />
          ))}
        </ul>
      ) : also.isError ? (
        <BlockFailed phrase="the rest of the day" onRetry={also.retry} />
      ) : (
        <SkeletonRows />
      )}
    </Block>
  )
}

function Counted({
  row: { key, label, icon: Icon, count, day },
  on,
}: {
  row: Omit<WeekCount, 'day'> & { count: number; day: NonNullable<WeekCount['day']> }
  on: string
}) {
  const [open, setOpen] = useState(false)
  const Toggle = open ? ExpandIcon : CollapseIcon
  return (
    <li data-also={key}>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 w-full items-center gap-2.5 px-3.5 text-left text-ui text-ink hover:bg-hover max-lg:text-row"
      >
        <Icon size={16} aria-hidden="true" className={`shrink-0 ${day.tone}`} />
        <span className="flex-1">{label}</span>
        <span className="text-meta text-muted tabular-nums">{count}</span>
        <Toggle size={14} aria-hidden="true" className="shrink-0 text-muted" />
      </button>
      {open && <day.List day={on} />}
    </li>
  )
}
