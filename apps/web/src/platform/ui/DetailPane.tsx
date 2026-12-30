import {
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import { tabbable } from 'tabbable'
import { keyDone } from '../editor/focused'
import { useCloseWhenCovered, useInertBehind } from './behindPanel'
import { useEscFromPage } from './escFromPage'
import { CloseIcon } from './icons'
import { LAYER } from './layers'
import { InPane, type Under, useFocusBack, useIsOnTop } from './onTop'
import { giveBack, openerNow } from './opener'
import { HeadSlot, ownArrows, PanelHead, type Steps } from './PanelHead'
import { InSheet, usePhone } from './phone'

/**
 * The shell's frame for one open item; the module renders the body. On a desk it is a panel over the
 * page's right side: the page keeps its place and can be used. On a phone it is a sheet with a scrim
 * and a focus trap. Not Radix Dialog, whose `aria-hidden` would hide the page beside the panel.
 */
export function DetailPane({
  label,
  onClose,
  head,
  under,
  children,
}: {
  /** The accessible name: what kind of thing is open, e.g. “Task”. */
  label: string
  onClose: () => void
  /** The bar of the inspector's panels, over a body that scrolls under it; `of` is what is shown. */
  head?: { of: string; kind: ReactNode; steps: Steps | null }
  /** What it is to the inspector, when it is in the page's address. */
  under?: Omit<Under, 'close'>
  children: ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)
  const body = useRef<HTMLDivElement>(null)
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const phone = usePhone()
  const { isOnTop, isCoveredNow } = useIsOnTop(label, { title: label, ...under, close: onClose })
  const keepFocus = useFocusBack(panel, isOnTop, panel)
  useEscFromPage(phone || !isOnTop ? null : onClose)
  useCloseWhenCovered(panel, phone || !isOnTop ? null : onClose)
  // Before the focus goes back: nothing inert takes it.
  useInertBehind(panel, phone && isOnTop, 'nav')

  // What opened it has the focus back once it is gone, unless its page has put it somewhere.
  const [opener] = useState(() => openerNow())
  useEffect(() => () => giveBack(opener()), [opener])

  // The panel is last in the DOM, and Escape only works while focus is inside.
  // A field inside that took focus itself (a search box with `autoFocus`) keeps it.
  useEffect(() => {
    if (isCoveredNow()) return
    if (!panel.current?.contains(document.activeElement)) panel.current?.focus()
    // eslint-disable-next-line react-hooks/exhaustive-deps -- as it opens, and only then.
  }, [])

  // Hang below the header, measured rather than hard-coded.
  const [top, setTop] = useState(0)
  useLayoutEffect(() => {
    const measure = () =>
      setTop(document.querySelector('header')?.getBoundingClientRect().bottom ?? 0)
    measure()
    window.addEventListener('resize', measure)
    return () => window.removeEventListener('resize', measure)
  }, [])

  // What has the focus goes with the thing shown, and the next press has to be heard here.
  const along = (go: (() => void) | null) =>
    go &&
    (() => {
      const at = document.activeElement
      if (body.current?.contains(at) || slot?.contains(at)) panel.current?.focus()
      go()
    })
  const steps = head?.steps
    ? { previous: along(head.steps.previous), next: along(head.steps.next) }
    : null
  // Before what has the focus hears them: ↓ on a menu's button would open the menu too.
  const onArrows = (e: KeyboardEvent) => {
    if (!steps || e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
    if (!(e.target instanceof HTMLElement) || ownArrows(e.target, e.currentTarget)) return
    e.preventDefault()
    ;(e.key === 'ArrowUp' ? steps.previous : steps.next)?.()
  }

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      // A body that backs out of something of its own (a menu, an inline edit) calls
      // `preventDefault`, and the pane stays open.
      if (keyDone(e.nativeEvent)) return
      e.preventDefault()
      onClose()
      return
    }
    if (e.key !== 'Tab' || !phone) return
    // The sheet traps Tab; `tabbable` decides the cycle's order and members.
    const items = panel.current ? tabbable(panel.current) : []
    const first = items[0]
    const last = items[items.length - 1]
    if (!first || !last) return e.preventDefault()
    const active = document.activeElement
    if (e.shiftKey && (active === first || active === panel.current)) {
      e.preventDefault()
      last.focus()
    } else if (!e.shiftKey && active === last) {
      e.preventDefault()
      first.focus()
    }
  }

  return (
    <InPane.Provider value={{ isCovered: !isOnTop }}>
      {phone && (
        <div
          aria-hidden="true"
          data-detail-backdrop
          onClick={onClose}
          style={{ top }}
          // The scrim stops at the tab bar.
          className={`fixed inset-x-0 bottom-16 ${LAYER.pane} bg-scrim`}
        />
      )}
      <div
        ref={panel}
        tabIndex={-1}
        role="dialog"
        aria-label={label}
        data-detail-mode={phone ? 'overlay' : 'pane'}
        onKeyDownCapture={onArrows}
        onKeyDown={onKeyDown}
        onFocus={keepFocus}
        // On a desk it is the page's right edge, down to the status bar; on a phone, a sheet 12px
        // in from the edges and above the tab bar.
        style={{ top: phone ? top + 12 : top }}
        className={`fixed ${isOnTop ? LAYER.pane : `${LAYER.covered} invisible`} flex flex-col ${head ? 'overflow-hidden' : 'overflow-y-auto p-5'} bg-float text-ink shadow-float focus:outline-none ${
          phone
            ? 'right-3 bottom-19 w-[calc(100%-1.5rem)] max-w-md rounded-container'
            : 'right-0 bottom-6 w-inspector'
        }`}
      >
        {head ? (
          <HeadSlot.Provider value={slot}>
            <PanelHead start={head.kind} steps={steps} onClose={onClose}>
              <span ref={setSlot} className="contents" />
            </PanelHead>
            <div
              key={head.of}
              ref={body}
              data-keeps-place="detail"
              className="relative flex min-h-0 flex-1 flex-col overflow-y-auto p-5"
            >
              {children}
            </div>
          </HeadSlot.Provider>
        ) : (
          children
        )}
      </div>
    </InPane.Provider>
  )
}

/** `trailing` holds controls for the whole item (Delete, Edit), before the close button. */
export function DetailHead({
  kind,
  onClose,
  trailing,
}: {
  kind: ReactNode
  onClose: () => void
  trailing?: ReactNode
}) {
  const inSheet = useContext(InSheet)
  return (
    <div className="flex min-w-0 items-start justify-between gap-3">
      <div className="flex min-w-0 items-center gap-1.5">{kind}</div>
      <div className="-mt-1 flex shrink-0 items-center gap-1">
        {trailing}
        {!inSheet && <CloseButton onClick={onClose} />}
      </div>
    </div>
  )
}

function CloseButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label="Close"
      data-detail-close
      className="flex h-9 w-9 items-center justify-center rounded-control text-muted hover:bg-hover hover:text-ink"
    >
      <CloseIcon size={16} className="h-4 w-4" />
    </button>
  )
}
