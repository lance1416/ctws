import { useQuery } from '@tanstack/react-query'
import { peopleQuery } from '../api'

/** Whether the account has a person; undefined while that is not known. */
export function useAnyPerson(): boolean | undefined {
  const people = useQuery(peopleQuery()).data
  return people && people.length > 0
}
