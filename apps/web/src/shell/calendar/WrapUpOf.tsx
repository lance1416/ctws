import { Link } from 'react-router-dom'
import { ForwardIcon, MarkDoneIcon } from '../../platform/ui/icons'
import type { WrapUpContribution } from '../contract'

/** What a day finished, opening the page it is wrapped up on. */
export function WrapUpOf({ day, wrapUp }: { day: string; wrapUp: WrapUpContribution }) {
  const finished = wrapUp.useFinished(day)
  return (
    <Link
      to={wrapUp.to(day)}
      data-wrap-up-of={day}
      className="flex min-h-7 items-center gap-2.5 text-ui text-ink hover:underline max-lg:min-h-12 max-lg:text-row"
    >
      <MarkDoneIcon size={14} aria-hidden="true" className="shrink-0 text-muted" />
      <span className="flex-1">
        {finished === undefined
          ? 'Wrap-up'
          : finished === 0
            ? 'Nothing finished'
            : `${finished} finished`}
      </span>
      <ForwardIcon size={14} aria-hidden="true" className="shrink-0 text-muted" />
    </Link>
  )
}
