import type { ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { ForwardIcon, MarkDoneIcon, WrapUpIcon } from '../../platform/ui/icons'
import { KIND_TEXT } from '../../platform/ui/kinds'
import type { WrapUpContribution } from '../contract'

/**
 * What a day finished, opening the page it is wrapped up on. `named`, it says what it is, where no
 * head over it does.
 */
export function WrapUpOf({
  day,
  wrapUp,
  named = false,
  sign,
}: {
  day: string
  wrapUp: WrapUpContribution
  named?: boolean
  /** Before a named one: its sign in the phone's month, when that has one. */
  sign?: ReactNode
}) {
  const finished = wrapUp.useFinished(day)
  const count =
    finished === undefined ? null : finished === 0 ? 'Nothing finished' : `${finished} finished`
  return (
    <Link
      to={wrapUp.to(day)}
      data-wrap-up-of={day}
      className="flex min-h-7 items-center gap-2.5 text-ui text-ink hover:underline max-lg:min-h-12 max-lg:text-row"
    >
      {sign !== undefined && (
        <span aria-hidden="true" className="mr-0.5 w-2 shrink-0">
          {sign}
        </span>
      )}
      {named ? (
        <WrapUpIcon size={16} aria-hidden="true" className={`shrink-0 ${KIND_TEXT.note}`} />
      ) : (
        <MarkDoneIcon size={14} aria-hidden="true" className="shrink-0 text-muted" />
      )}
      <span className="flex-1">{named ? 'Wrap-up' : (count ?? 'Wrap-up')}</span>
      {named && <span className="text-ui text-muted">{count}</span>}
      <ForwardIcon size={14} aria-hidden="true" className="shrink-0 text-muted" />
    </Link>
  )
}
