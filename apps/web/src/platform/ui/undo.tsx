import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { OFFLINE_WHY } from '../http/online'
import { refusalText } from '../http/retry'
import { isTypingTarget } from '../keyboard/keys'
import { heldForAccount } from './drafts'
import { Toast } from './Toast'

/** A write done and how to take it back: "Done", and the write that restores what was. */
export type Undoable = {
  said: string
  undo: () => Promise<unknown>
  /** A way on after Undo: Open what was moved. */
  also?: { label: string; onPress: () => void }
}

type Say = {
  /** The write went through: say so, and offer to take it back. */
  offer: (done: Undoable) => void
  /**
   * The write failed and the page is as it was. A refusal says why and is final; anything else
   * offers to try again, in `said` when it was more than one write.
   */
  failed: (retry: () => void, refused?: string | null, said?: string) => void
  /** What came of it, with nothing to do about it. */
  note: (said: string) => void
  /** What happened out of sight, and one thing to do about it. */
  tell: (said: string, action: { label: string; onPress: () => void }) => void
  /** Something still not saved, said for as long as it is; null once there is nothing. */
  stand: (standing: Standing | null) => void
}

/** What a line that stays says, what Retry does, unless it can do nothing, and closing it. */
type Standing = { said: string | null; retry: (() => void) | null; close: () => void }

const COULD_NOT_SAVE = 'Couldn’t save. Try again'

const UndoContext = createContext<Say | null>(null)

/**
 * The foot of the window for writes that answer before the server does: "Done. Undo" after one
 * that can be taken back, "Couldn't save. Try again" after one that failed. Only the last write
 * can be undone, by its Undo or by Ctrl Z while the line shows and nothing is being typed in.
 */
export function UndoProvider({ children }: { children: ReactNode }) {
  type Shown =
    | { kind: 'told'; said: string; action: { label: string; onPress: () => void }; n: number }
    | (Undoable & { kind: 'done'; n: number })
    | { kind: 'noted'; said: string; n: number }
    | {
        kind: 'failed'
        retry: () => void
        refused: string | null
        said?: string | undefined
        offline?: boolean
        n: number
      }
  const [shown, setShown] = useState<Shown | null>(null)
  const [standing, stand] = useState<Standing | null>(null)
  // Taken once: a second Undo, or Ctrl Z after it, finds nothing.
  const pending = useRef<Undoable | null>(null)
  // Each line its own, so a second "Done" starts its own few seconds.
  const count = useRef(0)
  const say = useMemo<Say & { takeBack: () => void }>(() => {
    const failed: Say['failed'] = (retry, refused, said) => {
      pending.current = null
      setShown({ kind: 'failed', retry, refused: refused ?? null, said, n: ++count.current })
    }
    const takeBack = () => {
      const last = pending.current
      if (!last) return
      pending.current = null
      setShown(null)
      // Refused (too late to put a photo back), it says why and is final.
      void last.undo().catch((e: unknown) =>
        failed(() => {
          pending.current = last
          takeBack()
        }, refusalText(e)),
      )
    }
    const offer = (done: Undoable) => {
      pending.current = done
      setShown({ kind: 'done', ...done, n: ++count.current })
    }
    const tell: Say['tell'] = (said, action) => {
      pending.current = null
      setShown({ kind: 'told', said, action, n: ++count.current })
    }
    const note = (said: string) => {
      pending.current = null
      setShown({ kind: 'noted', said, n: ++count.current })
    }
    return { offer, failed, note, tell, stand, takeBack }
  }, [])
  const { takeBack } = say

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const undoKey =
        (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'z'
      // In a field or the editor, Ctrl Z is theirs; vim's too.
      if (!undoKey || e.defaultPrevented || isTypingTarget(e.target) || !pending.current) return
      e.preventDefault()
      takeBack()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [takeBack])

  // Stable, so the line's few seconds are not started again by a render.
  const gone = useCallback(() => {
    pending.current = null
    setShown(null)
  }, [])
  // Undo and Retry are a write of whoever made the change, never the next account's.
  useEffect(() => heldForAccount(gone), [gone])
  return (
    <UndoContext.Provider value={say}>
      {children}
      {shown?.kind === 'told' && (
        <Toast
          key={shown.n}
          onGone={gone}
          action={{
            label: shown.action.label,
            onPress: () => {
              setShown(null)
              shown.action.onPress()
            },
          }}
        >
          {shown.said}
        </Toast>
      )}
      {shown?.kind === 'noted' && (
        <Toast key={shown.n} onGone={gone}>
          {shown.said}
        </Toast>
      )}
      {shown?.kind === 'done' && (
        <Toast
          key={shown.n}
          onGone={gone}
          action={{ label: 'Undo', onPress: takeBack }}
          also={shown.also}
        >
          {shown.said}
        </Toast>
      )}
      {shown?.kind === 'failed' &&
        (shown.refused ? (
          <Toast key={shown.n} onGone={gone}>
            {shown.refused}
          </Toast>
        ) : (
          <Toast
            key={shown.n}
            onGone={gone}
            action={{
              label: 'Retry',
              onPress: () => {
                // Offline, trying again could only fail: it says so, and nothing on the page moves.
                if (navigator.onLine === false)
                  return setShown({ ...shown, offline: true, n: ++count.current })
                setShown(null)
                shown.retry()
              },
            }}
          >
            {shown.offline ? OFFLINE_WHY : (shown.said ?? COULD_NOT_SAVE)}
          </Toast>
        ))}
      {/* A line of the moment is read first; this one is there again after it. */}
      {!shown && standing && (
        <Toast
          stands
          onGone={standing.close}
          {...(standing.retry ? { action: { label: 'Retry', onPress: standing.retry } } : {})}
        >
          {standing.said ?? COULD_NOT_SAVE}
        </Toast>
      )}
    </UndoContext.Provider>
  )
}

/** The foot's line for this page's writes; outside the provider (a test), a no-op. */
export function useUndo(): Say {
  return (
    useContext(UndoContext) ?? {
      offer: () => {},
      failed: () => {},
      note: () => {},
      tell: () => {},
      stand: () => {},
    }
  )
}
