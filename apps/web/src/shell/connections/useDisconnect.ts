import { type Connection, OBJECT_TYPES, type UndoStep } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { refusalText } from '../../platform/http/retry'
import { useUndo } from '../../platform/ui/undo'
import type { Subject } from '../layout/subject'
import { connectionKeys, disconnect, undoConnection } from './api'
import { whyLines } from './why'

/** Takes a write on a connection back: Undo's. */
export function useTakeBack(): (steps: UndoStep[]) => Promise<unknown> {
  const back = useMutation({
    mutationFn: undoConnection,
    meta: { changes: OBJECT_TYPES, awaits: [connectionKeys.all], ownsError: true },
  })
  return back.mutateAsync
}

/** Takes a connection away, with Undo. What a text or a third thing says of the two stays. */
export function useDisconnect(of: Subject) {
  const say = useUndo()
  const takeBack = useTakeBack()
  const off = useMutation({
    mutationFn: (row: Connection) => disconnect(of, row),
    meta: { changes: OBJECT_TYPES, awaits: [connectionKeys.all], ownsError: true },
  })
  /** `gone` runs once the row has left the list. */
  const run = (row: Connection, gone: () => void) => {
    off.mutate(row, {
      onSuccess: ({ reasons, undo }) => {
        const left = reasons.length > 0
        if (!left) gone()
        say.offer({
          said: left
            ? `Disconnected. ${row.title} is still listed: ${whyLines({ ...row, reasons }, of).join(', ')}`
            : `Disconnected from ${row.title}`,
          undo: () => takeBack(undo),
        })
      },
      onError: (error) => say.failed(() => run(row, gone), refusalText(error)),
    })
  }
  return run
}
