import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { refusalText } from '../../platform/http/retry'
import { useUndo } from '../../platform/ui/undo'

const FAILED = 'Couldn’t make a link.'

/**
 * Makes a link that `LinkOnce` shows: its answer alone has the token, and is let go of with the
 * window. Try again is there as long as the page is, since nothing else could show the link.
 */
export function useMakeLink<Of>(
  make: (of: Of) => Promise<{ token: string; expiresAt: string }>,
  {
    readAgain = () => {},
    isOver = () => Promise.resolve(false),
  }: {
    readAgain?: () => void
    /** Whether what the link is to is gone, which is then told. */
    isOver?: (error: unknown) => Promise<boolean>
  } = {},
) {
  const say = useUndo()
  const isHere = useRef(false)
  const isAsked = useRef(false)
  const unsay = useRef(() => {})
  useEffect(() => {
    isHere.current = true
    return () => {
      isHere.current = false
      unsay.current()
    }
  }, [])

  const making = useMutation({
    mutationFn: make,
    gcTime: 0,
    meta: { refresh: false, ownsError: true },
    onError: async (e, of) => {
      if (await isOver(e)) return
      if (!isHere.current) return say.note(FAILED)
      unsay.current = say.failed(() => ask(of), refusalText(e), FAILED)
    },
    onSettled: () => {
      isAsked.current = false
      // After a failure too: the link may be there, and its answer lost. The window does not wait.
      readAgain()
    },
  })
  // A second press comes before the page is drawn again.
  const ask = (of: Of) => {
    if (isAsked.current) return
    isAsked.current = true
    making.mutate(of)
  }
  return {
    ask,
    busy: making.isPending,
    made: making.data && { ...making.data, of: making.variables },
    letGo: making.reset,
  }
}
