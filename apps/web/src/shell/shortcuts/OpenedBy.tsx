import { Link } from 'react-router-dom'
import { KEY, LINK } from '../../platform/ui/buttonStyles'
import { settingsPath } from '../settings/paths'

/**
 * Which key opened this window, for one pressed without meaning to, and the way to where such keys
 * are turned off.
 */
export function OpenedBy({
  press,
  onLeave,
  className = '',
}: {
  press: string
  /** Puts the window away as the link is followed. */
  onLeave: () => void
  className?: string
}) {
  return (
    <p
      data-opened-by
      className={`flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-meta text-muted ${className}`}
    >
      <span className="inline-flex items-center gap-1.5">
        Opened with <kbd className={KEY}>{press.toUpperCase()}</kbd>
      </span>
      <Link to={settingsPath('shortcuts')} onClick={onLeave} className={LINK}>
        Shortcut settings
      </Link>
    </p>
  )
}
