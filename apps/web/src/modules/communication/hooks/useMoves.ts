import type { CommunicationResponse, CommunicationThreadId } from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { inTurn } from '../../../platform/http/inTurn'
import { refusalText } from '../../../platform/http/retry'
import { useUndo } from '../../../platform/ui/undo'
import { communicationKeys, patchMessage, renameThread } from '../api'

/**
 * Moving one message between threads: into another, or out into one of its own. Each says where
 * it went, with Undo, which puts it back in the thread it came from.
 */
export function useMoves() {
  const say = useUndo()
  const navigate = useNavigate()
  const move = useMutation({
    mutationFn: ({ m, to }: { m: CommunicationResponse; to: CommunicationThreadId | null }) =>
      inTurn(`thread-of:${m.id}`, () => patchMessage(m.id, { threadId: to })),
    meta: { changes: ['communication'], awaits: [communicationKeys.all], ownsError: true },
  })
  const rename = useMutation({
    mutationFn: ({ id, name }: { id: CommunicationThreadId; name: string }) =>
      renameThread(id, name),
    meta: { changes: ['communication'], awaits: [communicationKeys.all], ownsError: true },
  })
  const back = (m: CommunicationResponse, to: CommunicationThreadId | null) => () =>
    move.mutateAsync({ m, to })
  // Its thread went with it: Undo gives it one of its own again, by the name it had.
  const restore = (m: CommunicationResponse, name: string | null) => async () => {
    const moved = await move.mutateAsync({ m, to: null })
    if (name !== null) await rename.mutateAsync({ id: moved.threadId, name })
  }
  // Awaited, not said in `mutate`'s own callbacks: those are dropped once the page is left, and
  // moving a thread's only message leaves it.
  const into = async (
    m: CommunicationResponse,
    to: CommunicationThreadId,
    title: string,
    left: { customTitle: string | null } | null,
  ): Promise<void> => {
    try {
      await move.mutateAsync({ m, to })
    } catch (e) {
      say.failed(() => void into(m, to, title, left), refusalText(e))
      return
    }
    say.offer({
      said: `Added to ${title}`,
      undo: left ? restore(m, left.customTitle) : back(m, m.threadId),
    })
  }
  return {
    busy: move.isPending,
    /** Add to another thread: "Added to Onsite dates". `left`: its thread, when alone in it. */
    into,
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
