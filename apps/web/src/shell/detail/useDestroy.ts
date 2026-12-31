import type { DeletedResponse, ObjectType } from '@ctws/contracts'
import { useMutation, type QueryKey } from '@tanstack/react-query'
import { useForgetRecent } from '../search/recent'

/** Deletes the thing a pane shows: forgets it from Recent, then `onDone` (the pane closes). */
export function useDestroy({
  type,
  id,
  remove,
  awaits,
  onDone,
}: {
  type: ObjectType
  id: string
  remove: () => Promise<DeletedResponse>
  awaits: readonly QueryKey[]
  onDone: (answer: DeletedResponse) => void
}) {
  const forget = useForgetRecent()
  return useMutation({
    mutationFn: remove,
    meta: { changes: [type], awaits, ownsError: true },
    onSuccess: (answer) => {
      forget(type, id)
      onDone(answer)
    },
  })
}
