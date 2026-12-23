import type { PersonResponse, TouchEvery } from '@ctws/contracts'
import { useMutation, useQuery } from '@tanstack/react-query'
import { refusalText } from '../../../platform/http/retry'
import { useUndo } from '../../../platform/ui/undo'
import { patchPerson, peopleKeys, personTouchQuery } from '../api'

/**
 * How often to be in touch with someone: their own rhythm, what their circles give, and the day it
 * falls due. A choice shows as it is made; the day follows once the server has worked it out.
 */
export function useRhythm(person: PersonResponse) {
  const say = useUndo()
  const touch = useQuery(personTouchQuery(person.id))
  const save = useMutation({
    mutationFn: (touchEvery: TouchEvery | null) => patchPerson(person.id, { touchEvery }),
    onError: (e, next) => say.failed(() => save.mutate(next), refusalText(e)),
    meta: { changes: ['person'], awaits: [peopleKeys.list, peopleKeys.touch], ownsError: true },
  })
  return {
    touch,
    own: save.isPending ? save.variables : person.touchEvery,
    set: (next: TouchEvery | null) => save.mutate(next),
  }
}
