import type { TouchEvery } from '@ctws/contracts'
import { useMutation, type QueryKey } from '@tanstack/react-query'
import { useRef } from 'react'
import { refusalText } from '../../../platform/http/retry'
import { useUndo } from '../../../platform/ui/undo'

/**
 * How often to be in touch, a person's own or a circle's, shown as it is chosen. The saves go one
 * at a time, so of two quick choices the last is the one kept.
 */
export function useTouchEvery({
  id,
  stored,
  write,
  awaits,
}: {
  id: string
  stored: TouchEvery | null
  write: (next: TouchEvery | null) => Promise<unknown>
  awaits: QueryKey[]
}) {
  const say = useUndo()
  const last = useRef(0)
  const save = useMutation({
    mutationFn: ({ next }: { next: TouchEvery | null; turn: number }) => write(next),
    scope: { id: `touch-every:${id}` },
    onError: (e, { next, turn }) => {
      // One chosen since stands in its place: a Retry would undo that.
      if (turn === last.current) say.failed(() => set(next), refusalText(e))
    },
    meta: { changes: ['person'], awaits, ownsError: true },
  })
  const set = (next: TouchEvery | null) => save.mutate({ next, turn: ++last.current })
  return { own: save.isPending ? save.variables.next : stored, set }
}
