import type { PersonResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { patchPerson, peopleKeys, personTouchQuery } from '../api'
import { useTouchEvery } from './useTouchEvery'

/**
 * How often to be in touch with someone: their own rhythm, what their circles give, and the day it
 * falls due, which follows a choice once the server has worked it out.
 */
export function useRhythm(person: PersonResponse) {
  const touch = useQuery(personTouchQuery(person.id))
  const every = useTouchEvery({
    id: person.id,
    stored: person.touchEvery,
    write: (touchEvery) => patchPerson(person.id, { touchEvery }),
    awaits: [peopleKeys.list, peopleKeys.touch],
  })
  return { touch, ...every }
}
