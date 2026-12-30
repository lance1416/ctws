import { useSearchParams } from 'react-router-dom'
import { dayIn } from '../../platform/time/dates'
import { INSPECT } from '../layout/inspectorAddress'

/**
 * What the calendar shows, in the address so that a reload and Back keep it: the day chosen
 * (`?day=`), and the month (`?month=2027-03`) when it is not that day's, or today's with none.
 */
export function useCalendarAddress(today: string) {
  const [params, setParams] = useSearchParams()
  const day = dayIn(params.get('day'))
  /** A day of the month shown. */
  const cursor = dayIn(`${params.get('month')}-01`) ?? day ?? today
  /** `alone`: the day's panel lies over the grid, where the inspector would be. */
  const go = (to: { day?: string | null; cursor?: string; alone?: boolean }) =>
    setParams(
      (prev) => {
        const next = new URLSearchParams(prev)
        const chosen = to.day === undefined ? day : to.day
        const month = (to.cursor ?? cursor).slice(0, 7)
        if (chosen) next.set('day', chosen)
        else next.delete('day')
        if (month === (chosen ?? today).slice(0, 7)) next.delete('month')
        else next.set('month', month)
        if (to.alone) next.delete(INSPECT)
        return next
      },
      // Drawn before the next press, which steps from the month shown.
      { replace: true, flushSync: true },
    )
  return { day, cursor, go }
}
