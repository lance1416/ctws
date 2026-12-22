import type { CommunicationResponse, CommunicationThreadId } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { refusalText } from '../../../platform/http/retry'
import { useUndo } from '../../../platform/ui/undo'
import { communicationKeys, patchMessage } from '../api'

/**
 * Moving one message between threads: into another, or out into one of its own. Each says where
 * it went, with Undo, which puts it back in the thread it came from.
 */
export function useMoves() {
  const say = useUndo()
  const navigate = useNavigate()
  const move = useMutation({
    mutationFn: ({ m, to }: { m: CommunicationResponse; to: CommunicationThreadId | null }) =>
      patchMessage(m.id, { threadId: to }),
    meta: { changes: ['communication'], awaits: [communicationKeys.all], ownsError: true },
  })
  const back = (m: CommunicationResponse, to: CommunicationThreadId | null) => () =>
    move.mutateAsync({ m, to })
  return {
    busy: move.isPending,
    /** Add to another thread: "Added to Onsite dates". `alone`: it was its thread's only one. */
    into: (m: CommunicationResponse, to: CommunicationThreadId, title: string, alone: boolean) =>
      move.mutate(
        { m, to },
        {
          onSuccess: () =>
            say.offer({
              said: `Added to ${title}`,
              // Alone, its thread went with the move: Undo gives it one of its own again.
              undo: back(m, alone ? null : m.threadId),
            }),
          onError: (e) => say.failed(() => move.mutate({ m, to }), refusalText(e)),
        },
      ),
    /** Move out of this thread: a thread of its own, titled by its subject. */
    out: (m: CommunicationResponse) =>
      move.mutate(
        { m, to: null },
        {
          onSuccess: (moved) =>
            say.offer({
              said: 'Moved to its own thread',
              undo: back(m, m.threadId),
              also: {
                label: 'Open',
                onPress: () => navigate(`/communication/threads/${moved.threadId}`),
              },
            }),
          onError: (e) => say.failed(() => move.mutate({ m, to: null }), refusalText(e)),
        },
      ),
  }
}
