import { useQuery } from '@tanstack/react-query'
import { dayTasksQuery } from '../api'

/** How many tasks a day finished; undefined until it is known. */
export const useFinishedOn = (day: string): number | undefined =>
  useQuery(dayTasksQuery(day)).data?.projects.reduce((n, p) => n + p.finished.length, 0)
