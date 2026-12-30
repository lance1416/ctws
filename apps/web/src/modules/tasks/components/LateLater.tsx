import { Link } from 'react-router-dom'
import { ForwardIcon } from '../../../platform/ui/icons'
import { LATE_TASKS } from '../hooks/useLate'
import { ALL_ROW } from './TodayLists'

/** At the foot of Today's late list: how many more are late and wait for the day they are planned for. */
export function LateLater({ count }: { count: number }) {
  return (
    <Link to={LATE_TASKS} data-late-later className={`${ALL_ROW} justify-between gap-2`}>
      {count === 1 ? '1 more is late' : `${count} more are late`}, planned for later
      <ForwardIcon size={14} aria-hidden="true" className="shrink-0" />
    </Link>
  )
}
