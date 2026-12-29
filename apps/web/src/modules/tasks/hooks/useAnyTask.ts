import { useQuery } from '@tanstack/react-query'
import { allTasksQuery } from '../api'

/** Whether the account has a task, open or done; undefined while that is not known. */
export function useAnyTask(): boolean | undefined {
  const all = useQuery(allTasksQuery()).data
  return all && (all.tasks.length > 0 || all.projects.some((p) => p.done > 0 || p.cancelled > 0))
}
