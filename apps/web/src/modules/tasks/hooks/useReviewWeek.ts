import { addDays } from '@ctws/core/day'
import { useSearchParams } from 'react-router-dom'
import { dayIn, nextMonday } from '../../../platform/time/dates'
import { useAccountToday } from '../../../shell/auth'

/** The Monday of a day's week, which names it. */
export const mondayOf = (day: string) => addDays(nextMonday(day), -7)

/**
 * The week under review, by its Monday, in the address (`?week=`) so the weeks in the sidebar and
 * the page agree and a reload stays on it. Any day of a week opens it. Without one it is last week, the one a review is of;
 * this week, so far, is there to choose.
 */
export function useReviewWeek() {
  const [params, setParams] = useSearchParams()
  const thisMonday = mondayOf(useAccountToday())
  const lastMonday = addDays(thisMonday, -7)
  const asked = dayIn(params.get('week'))
  const askedMonday = asked && mondayOf(asked)
  const monday = askedMonday && askedMonday <= thisMonday ? askedMonday : lastMonday
  const show = (week: string) =>
    setParams((prev) => {
      const next = new URLSearchParams(prev)
      // A week chosen leaves Done for the week.
      next.delete('view')
      // And a phone's list of weeks it was chosen from.
      next.delete('list')
      if (week === lastMonday) next.delete('week')
      else next.set('week', week)
      return next
    })
  return { monday, thisMonday, show }
}
