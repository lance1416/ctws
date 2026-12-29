import { OBJECT_TYPES } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { refusalText } from '../../platform/http/retry'
import { useUndo } from '../../platform/ui/undo'
import type { Subject } from '../layout/subject'
import type { Endpoint } from '../links/api'
import { connect, JOINED, endOf } from './api'
import { wordOf } from './words'

/** Connects what a form has just made to the thing it was made for; connected already, it stays so. */
export function useJoin(): (to: Subject, made: Endpoint) => void {
  const say = useUndo()
  const join = useMutation({
    mutationFn: ({ to, made }: { to: Subject; made: Endpoint }) =>
      connect({ from: endOf(to), to: made }),
    meta: { changes: OBJECT_TYPES, awaits: JOINED, ownsError: true },
    onError: (error, asked) =>
      say.failed(
        () => join.mutate(asked),
        refusalText(error),
        `The ${wordOf(asked.made.type)} is made. Couldn’t connect it to ${asked.to.title}`,
      ),
  })
  return (to, made) => join.mutate({ to, made })
}
