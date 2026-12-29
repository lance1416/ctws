import { Link } from 'react-router-dom'
import { GoOnIcon } from './icons'

/** In a block's head, when it holds fewer than there are: the full list, and how many it has. */
export function AllOfThem({ to, count }: { to: string; count: number }) {
  return (
    <Link
      to={to}
      className="mr-1.5 inline-flex items-center gap-1 text-meta text-muted hover:text-ink max-lg:tap"
    >
      All {count}
      <GoOnIcon size={12} aria-hidden="true" />
    </Link>
  )
}
