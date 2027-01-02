import { useQueryClient } from '@tanstack/react-query'
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { OFFLINE_WHY } from '../http/online'
import { refusalText } from '../http/retry'
import { isTypingTarget } from '../keyboard/keys'
import { heldForAccount } from './drafts'
import { Foot, Toast, ToastLine } from './Toast'

/** Words for the foot; where names in them are cut, a reader still has them whole. */
export type Said = string | { short: string; whole: string }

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
   * offers to try again, in `said` when it was more than one write. Returns what takes the line
   * away, for a page that alone could try again.
   */
  failed: (retry: () => void, refused?: string | null, said?: string) => () => void
  /** What came of it, with nothing to do about it. */
  note: (said: Said) => void
  /**
   * What somebody else did, said once nothing else is: it takes the place of no Undo, by its line or
   * by Ctrl Z.
   */
  news: (said: string) => void
  /** What happened out of sight, and one thing to do about it. */
  tell: (said: Said, action: { label: string; onPress: () => void }) => void
  /** Something still not saved, said for as long as it is by whose it is; null once there is nothing. */
  stand: (whose: string, standing: Standing | null) => void
}

/** What a line that stays says, what can be done about it, and closing it. */
type Standing = {
  said: string | null
  action: { label: string; onPress: () => void } | null
  close: () => void
}

const COULD_NOT_SAVE = 'Couldn’t save'

const UndoContext = createContext<Say | null>(null)

/**
 * The foot of the window for writes that answer before the server does: "Done. Undo" after one
 * that can be taken back, "Couldn’t save", with Try again, after one that failed. Only the last write
 * can be undone, by its Undo while the line shows, or by Ctrl Z, until the next write, where
 * nothing is being typed in.
 */
export function UndoProvider({ children }: { children: ReactNode }) {
  type Shown =
    | { kind: 'told'; said: Said; action: { label: string; onPress: () => void }; n: number }
    | (Undoable & { kind: 'done'; n: number })
    | { kind: 'noted'; said: Said; n: number }
    | {
        kind: 'failed'
        retry: () => void
        refused: string | null
        said?: string | undefined
        offline?: boolean
        n: number
      }
  const [shown, setShown] = useState<Shown | null>(null)
  const [news, setNews] = useState<readonly string[]>([])
  /** In the order they came: the first stands lowest. */
  const [standing, setStanding] = useState<ReadonlyMap<string, Standing>>(new Map())
  // Read out as it comes, not each time it is back after a line of the moment.
  const [readOut, setReadOut] = useState<ReadonlySet<string>>(new Set())
  const mutations = useQueryClient().getMutationCache()
  // Taken once: a second Undo, or Ctrl Z after it, finds nothing.
  const pending = useRef<Undoable | null>(null)
  /** Its line has gone by itself: it can be taken back until something else is written. */
  const faded = useRef(false)
  // Each line its own, so a second "Done" starts its own few seconds.
  const count = useRef(0)
  const say = useMemo<Say & { takeBack: () => void }>(() => {
    const failed: Say['failed'] = (retry, refused, said) => {
      pending.current = null
      const n = ++count.current
      setShown({ kind: 'failed', retry, refused: refused ?? null, said, n })
      return () => setShown((now) => (now?.n === n ? null : now))
    }
    const takeBack = () => {
      const last = pending.current
      if (!last) return
      pending.current = null
      // With its line gone, what Ctrl Z took back would otherwise go unsaid.
      if (faded.current)
        setShown({ kind: 'noted', said: `Taken back: ${last.said}`, n: ++count.current })
      else setShown(null)
      faded.current = false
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
      faded.current = false
      setShown({ kind: 'done', ...done, n: ++count.current })
    }
    const tell: Say['tell'] = (said, action) => {
      pending.current = null
      setShown({ kind: 'told', said, action, n: ++count.current })
    }
    const stand: Say['stand'] = (whose, next) => {
      setStanding((was) => {
        if (!next && !was.has(whose)) return was
        const now = new Map(was)
        if (next) now.set(whose, next)
        else now.delete(whose)
        return now
      })
      if (!next) setReadOut((was) => new Set([...was].filter((w) => w !== whose)))
    }
    const note = (said: Said) => {
      pending.current = null
      setShown({ kind: 'noted', said, n: ++count.current })
    }
    const news = (said: string) => setNews((was) => [...was, said])
    return { offer, failed, note, tell, stand, news, takeBack }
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
  const fade = useCallback(() => {
    faded.current = pending.current !== null
    setShown(null)
  }, [])
  // The next write is what Ctrl Z would then be taken to mean.
  useEffect(
    () =>
      mutations.subscribe((event) => {
        if (event.type !== 'added' || !faded.current) return
        faded.current = false
        pending.current = null
      }),
    [mutations],
  )
  const heard = useCallback(() => setNews(([, ...rest]) => rest), [])
  // Undo and Try again are a write of whoever made the change, never the next account's.
  useEffect(
    () =>
      heldForAccount(() => {
        gone()
        setNews([])
      }),
    [gone],
  )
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
          <Words said={shown.said} />
        </Toast>
      )}
      {shown?.kind === 'noted' && (
        <Toast key={shown.n} onGone={gone}>
          <Words said={shown.said} />
        </Toast>
      )}
      {shown?.kind === 'done' && (
        <Toast
          key={shown.n}
          onGone={fade}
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
              label: 'Try again',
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
      {!shown && news[0] && (
        <Toast key={`news ${news.length}`} onGone={heard}>
          {news[0]}
        </Toast>
      )}
      {/* A line of the moment is read first; this one is there again after it. */}
      {!shown && news.length === 0 && standing.size > 0 && (
        <Foot>
          {[...standing].map(([whose, line]) => (
            <StandingLine
              key={whose}
              line={line}
              isNew={!readOut.has(whose)}
              onRead={() => setReadOut((was) => new Set(was).add(whose))}
            />
          ))}
        </Foot>
      )}
    </UndoContext.Provider>
  )
}

function Words({ said }: { said: Said }) {
  if (typeof said === 'string') return said
  return (
    <>
      <span aria-hidden="true">{said.short}</span>
      <span className="sr-only">{said.whole}</span>
    </>
  )
}

function StandingLine({
  line,
  isNew,
  onRead,
}: {
  line: Standing
  isNew: boolean
  onRead: () => void
}) {
  const [quiet] = useState(!isNew)
  const read = useEffectEvent(onRead)
  useEffect(() => read(), [])
  return (
    <ToastLine
      stands
      quiet={quiet}
      onGone={line.close}
      {...(line.action ? { action: line.action } : {})}
    >
      {line.said ?? COULD_NOT_SAVE}
    </ToastLine>
  )
}

/** The foot's line for this page's writes; outside the provider (a test), a no-op. */
export function useUndo(): Say {
  return (
    useContext(UndoContext) ?? {
      offer: () => {},
      failed: () => () => {},
      note: () => {},
      news: () => {},
      tell: () => {},
      stand: () => {},
    }
  )
}
