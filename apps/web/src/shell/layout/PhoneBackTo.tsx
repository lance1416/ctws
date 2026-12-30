import { Link } from 'react-router-dom'
import { BackIcon } from '../../platform/ui/icons'

/** A phone page's way back to the page it is always under, by its name. */
export function PhoneBackTo({ to, label }: { to: string; label: string }) {
  return (
    <Link
      to={to}
      className="-ml-1 flex min-h-11 items-center gap-1 self-start text-prose text-task-t lg:hidden"
    >
      <BackIcon size={20} aria-hidden="true" />
      {label}
    </Link>
  )
}
