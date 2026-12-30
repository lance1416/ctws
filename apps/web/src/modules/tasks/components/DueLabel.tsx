import { DUE_CHIP, DUE_TEXT } from '../../../platform/time/dueTone'
import { FlagIcon, LockIcon } from '../../../platform/ui/icons'
import type { Waiting } from '../logic/blockedLabel'
import type { TreeDue } from '../logic/tree/treeDue'

const CHIP = 'rounded-control px-2 font-medium'

/**
 * The Due column: a flag on red once missed, on amber today and tomorrow, later grey words.
 * `named` writes "Due" too, with the flag on any day, where no column says it.
 */
export function DueLabel({
  due,
  under = false,
  named = false,
}: {
  due: TreeDue
  under?: boolean
  named?: boolean
}) {
  return (
    <span
      // The copy under the title, for a tree too narrow for the column, is the column's twin.
      {...{ [under ? 'data-row-due-under' : 'data-row-due']: due.tone }}
      className={`inline-flex min-w-0 items-center gap-1 text-meta whitespace-nowrap tabular-nums h-5 ${due.tone === 'quiet' ? DUE_TEXT.quiet : `${CHIP} ${DUE_CHIP[due.tone]}`}`}
    >
      {!named && <span className="sr-only">Due </span>}
      {(named || due.tone !== 'quiet') && (
        <FlagIcon size={12} aria-hidden="true" className="shrink-0" />
      )}
      {named && 'Due '}
      {due.text}
    </span>
  )
}

/**
 * What an unfinished task waits on, behind a lock, on a line of its own under its name. A long name
 * is cut, on a phone after two lines, and the count after it is not. Every name shows on hover, and under the line while the
 * keyboard is on its row or card.
 */
export function WaitingOn({ on }: { on: Waiting }) {
  return (
    <span
      data-row-waiting
      title={on.whole}
      className="relative flex min-w-0 items-center gap-1 text-meta text-warn-t max-lg:items-start"
    >
      <LockIcon size={12} aria-hidden="true" className="shrink-0 max-lg:mt-0.75" />
      <span className="truncate max-lg:line-clamp-2 max-lg:wrap-anywhere max-lg:whitespace-normal">
        {on.first}
      </span>
      {on.more && (
        <>
          <span aria-hidden="true" className="shrink-0">
            {on.more}
          </span>
          <span className="sr-only">, {on.rest}</span>
          <span
            aria-hidden="true"
            data-waiting-names
            className="absolute top-full left-0 z-20 hidden w-max max-w-full rounded-control bg-float px-2 py-1 wrap-anywhere whitespace-normal text-ink shadow-float group-focus-visible:block group-has-[[data-handle-id]:focus-visible]:block"
          >
            {on.whole}
          </span>
        </>
      )}
    </span>
  )
}
