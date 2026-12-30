import { Link } from 'react-router-dom'
import { BUTTON } from '../../../../platform/ui/buttonStyles'
import { WrapUpIcon } from '../../../../platform/ui/icons'
import { useWrapUpAt } from '../../../../shell/auth'
import { FROM_TODAY, WRAP_UP } from '../../logic/wrapUp'

/** Today's way to its wrap-up, always there. */
export function WrapUpButton() {
  return (
    <Link to={WRAP_UP} state={FROM_TODAY} className={BUTTON.secondary}>
      <WrapUpIcon size={16} aria-hidden="true" className="text-muted" />
      Wrap up the day
    </Link>
  )
}

/** After the account's wrap-up time, a line that offers it; never with the time off. */
export function WrapUpLine({ now }: { /** The time of day, `HH:mm`. */ now: string }) {
  const [at] = useWrapUpAt()
  if (at === null || now < at) return null
  return (
    // The tint is see-through: on the page's own grey it would be darker than on a block.
    <div data-wrap-up-line className="rounded-control bg-panel">
      <div className="flex min-h-11 items-center gap-2.5 rounded-control bg-meeting-bg py-1.5 pr-2 pl-3 text-ui text-ink">
        <WrapUpIcon size={16} aria-hidden="true" className="shrink-0 text-meeting-t" />
        <span className="flex-1">See what you did today and move the rest.</span>
        <Link to={WRAP_UP} state={FROM_TODAY} className={`${BUTTON.small} bg-panel`}>
          Wrap up the day
        </Link>
      </div>
    </div>
  )
}
