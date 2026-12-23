import type { PersonId } from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { isOffline, OFFLINE_WHY } from '../../../platform/http/online'
import { refusalText } from '../../../platform/http/retry'
import { shortDay } from '../../../platform/time/dates'
import { useUndo } from '../../../platform/ui/undo'
import { getInTouchQuery, peopleKeys, touchLater, type GetInTouch } from '../api'

type Move = { person: GetInTouch; until: string; today: string }

/**
 * Later: someone due leaves Get in touch until a day, this once. Shown at once and put back if it
 * cannot be saved; Undo makes them due again since the day they were.
 */
export function useLater(today: string) {
  const qc = useQueryClient()
  const say = useUndo()

  const show = async (day: string, next: (now: GetInTouch[] | undefined) => typeof now) => {
    const { queryKey } = getInTouchQuery(day)
    // A read on its way would put back what this changes.
    await qc.cancelQueries({ queryKey })
    qc.setQueryData(queryKey, next)
  }
  const without = (list: GetInTouch[] | undefined, id: PersonId) =>
    list?.filter((r) => r.personId !== id)
  /** Among the rows there are now, where the longest due first has them. */
  const withThem = (list: GetInTouch[] | undefined, person: GetInTouch) => {
    const others = without(list, person.personId)
    if (!others) return list
    const at = others.findIndex((r) => r.dueOn > person.dueOn)
    return at < 0 ? [...others, person] : others.toSpliced(at, 0, person)
  }

  const move = useMutation({
    mutationFn: ({ person, until }: Move) => touchLater(person.personId, until),
    onMutate: ({ person, today: day }) => show(day, (now) => without(now, person.personId)),
    onError: (e, vars) => {
      qc.setQueryData(getInTouchQuery(vars.today).queryKey, (now) => withThem(now, vars.person))
      say.failed(() => move.mutate(vars), refusalText(e))
    },
    onSuccess: (_, { person, until, today: day }) =>
      say.offer({
        said: `Moved to ${shortDay(until, day)}`,
        undo: () => back.mutateAsync({ person, today: day }),
      }),
    meta: { changes: [], awaits: [peopleKeys.touch], ownsError: true },
  })

  const back = useMutation({
    // The day they were due already, rather than none: put off before, it was that day's.
    mutationFn: ({ person }: Omit<Move, 'until'>) => touchLater(person.personId, person.dueOn),
    onMutate: ({ person, today: day }) => show(day, (now) => withThem(now, person)),
    onError: (_, { person, today: day }) => {
      qc.setQueryData(getInTouchQuery(day).queryKey, (now) => without(now, person.personId))
    },
    meta: { changes: [], awaits: [peopleKeys.touch], ownsError: true },
  })

  return (person: GetInTouch, until: string) => {
    if (isOffline()) say.failed(() => {}, OFFLINE_WHY)
    else move.mutate({ person, until, today })
  }
}
