import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useMemo,
  useRef,
  useState,
} from 'react'
import type { Subject } from '../layout/subject'
import { ConnectWindow } from './ConnectWindow'

type Asked = { of: Subject; to: Subject | null; n: number }
type Held = {
  asked: Asked | null
  open: (of: Subject, to?: Subject) => void
  /** Closes that window only: another may be open by the time a save in it is done. */
  close: (n: number) => void
}

const ConnectContext = createContext<Held | null>(null)

/** Holds the Connect window, which its button, a row's "Add a reason…" and L all open. */
export function ConnectProvider({ children }: { children: ReactNode }) {
  const [asked, setAsked] = useState<Asked | null>(null)
  // Counted past a window that closed: the next one is not that one.
  const count = useRef(0)
  const open = useCallback(
    (of: Subject, to?: Subject) => setAsked({ of, to: to ?? null, n: ++count.current }),
    [],
  )
  const close = useCallback((n: number) => setAsked((was) => (was?.n === n ? null : was)), [])
  const held = useMemo(() => ({ asked, open, close }), [asked, open, close])
  return <ConnectContext.Provider value={held}>{children}</ConnectContext.Provider>
}

function useHeld(): Held {
  const held = useContext(ConnectContext)
  if (!held) throw new Error('useConnect needs a ConnectProvider')
  return held
}

/** Where the window is drawn: in the frame, which knows how a new thing is made. */
export function ConnectHere() {
  const { asked, close } = useHeld()
  return (
    asked && (
      <ConnectWindow key={asked.n} of={asked.of} to={asked.to} onClose={() => close(asked.n)} />
    )
  )
}

/** Opens "Connect to …" for a thing; with the other one, at the line that says why. */
export const useConnect = () => useHeld().open
