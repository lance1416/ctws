import { FlagIcon, LockIcon } from '../../../platform/ui/icons'
import type { TreeDue } from '../logic/tree/treeDue'

const DUE_TONE = {
  soon: 'h-5 rounded-control bg-warn-bg px-2 font-medium text-warn-t',
  late: 'h-5 rounded-control bg-stop-bg px-2 font-medium text-stop-t',
  quiet: 'h-5 text-muted',
} as const

/**
 * The Due column: within the week a flag on amber, missed one on red, further off grey words.
 */
export function DueLabel({ due, under = false }: { due: TreeDue; under?: boolean }) {
  return (
    <span
      // The copy under the title, for a tree too narrow for the column, is the column's twin.
      {...{ [under ? 'data-row-due-under' : 'data-row-due']: due.tone }}
      className={`inline-flex min-w-0 items-center gap-1 text-meta whitespace-nowrap tabular-nums ${DUE_TONE[due.tone]}`}
    >
      <span className="sr-only">Due </span>
      {(due.tone === 'soon' || due.tone === 'late') && (
        <FlagIcon size={12} aria-hidden="true" className="shrink-0" />
      )}
      {due.text}
    </span>
  )
}

/** Waiting, behind a lock, for a leaf something unfinished holds up: beside its deadline, if any. */
export function WaitingLabel({ under = false }: { under?: boolean }) {
  return (
    <span
      {...{ [under ? 'data-row-waiting-under' : 'data-row-waiting']: true }}
      className="inline-flex h-5 items-center gap-1 text-meta font-medium whitespace-nowrap text-warn-t"
    >
      <LockIcon size={12} aria-hidden="true" className="shrink-0" />
      Waiting
    </span>
  )
}
