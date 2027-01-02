import * as Dialog from '@radix-ui/react-dialog'
import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from 'react'
import { escapeInEditor } from '../editor/focused'
import { enterOverlay, exitOverlay } from '../keyboard/overlayState'
import { BUTTON } from './buttonStyles'
import { InCover, LAYER } from './layers'
import { giveBack, openerNow, type Opener } from './opener'
import { UnsavedAsk } from './UnsavedAsk'
import { OutOfTeamBox } from './OutOfTeam'
import { useAccessEnded } from '../http/access'
import { useOutOfTeam } from '../http/outOfTeam'
import { useUnsavedText } from './unsavedText'
import { usePhone } from './phone'
import type { UnsavedGuard } from './unsavedGuard'

const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * A modal layer on Radix's Dialog: focus trap, Escape and press-outside are Radix's, the look is
 * ours. The detail pane is not one of these: it has to coexist with the list it opened from.
 */
export function Modal({
  title,
  onClose: close,
  initialFocus,
  dismissLabel = 'Close',
  unsaved = false,
  palette = false,
  wide = false,
  narrow = false,
  picker = false,
  steps = false,
  children,
}: {
  title: string
  onClose: () => void
  /** What takes focus when the layer opens, instead of the first tabbable thing. */
  initialFocus?: RefObject<HTMLElement | null>
  /** The header's own dismiss control. `null` on a layer whose footer already carries Cancel. */
  dismissLabel?: string | null
  /**
   * Something typed in would be lost by the footer's Cancel, which asks first (`useCancel`).
   * Escape, the scrim and the header's dismiss close without asking: the form keeps what was
   * typed for when it opens again (`drafts`).
   */
  unsaved?: boolean
  /** A palette (search, the key list): no title row, and wide enough for columns. */
  palette?: boolean
  /** Three columns of content (the key list). */
  wide?: boolean
  /** One question and two buttons (a delete's). */
  narrow?: boolean
  /** A palette at a picker's 380: no title row, one column of rows. */
  picker?: boolean
  /** A window with a head and a foot of its own, which on a phone is the whole screen. */
  steps?: boolean
  children: ReactNode
}) {
  // These layers have no trigger element (`?` and `n` are keys), so the opener is captured during
  // render, before Radix moves focus into the panel, and focus goes back to it on close.
  const opener = useRef<Opener | null>(null)
  if (opener.current === null) opener.current = openerNow()

  // The document-level single keys (`/`, `f`, `?`, the `g` chords) stand down under a layer.
  useEffect(() => {
    enterOverlay()
    return exitOverlay
  }, [])

  useUnsavedText(() => (unsaved ? [] : null))
  // Out of the page's team, what is typed is kept nowhere else: only Cancel, which asks, lets it go.
  const isHeld = useOutOfTeam() !== null && unsaved
  const hasEnded = useAccessEnded()
  const onClose = () => {
    if (!isHeld) close()
  }
  const guard = useCloseGuard(unsaved, close)
  const layer = useContext(InCover) ? LAYER.cover : LAYER.pane
  // On a phone a picker, search or a form takes the whole screen, over a sheet it came from.
  const full = usePhone() && (picker || steps || (palette && !narrow))

  return (
    <Dialog.Root
      open
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
    >
      <Dialog.Portal>
        {/* The scrim is the scroll container, so a tall panel scrolls the layer, not the page. */}
        <Dialog.Overlay
          // Closed on the press, and only one that starts on the scrim: Radix's own outside click
          // is armed a macrotask after mount and can miss a press made as the layer opens.
          onMouseDown={(e) => {
            if (e.target === e.currentTarget) onClose()
          }}
          // `max-sm:pt-24`: the top bar stays above the scrim and is two rows tall on a phone.
          className={
            full
              ? 'fixed inset-0 z-40 flex bg-float pt-[env(safe-area-inset-top)] has-[[data-phone-form-bar]]:overflow-y-auto has-[[data-phone-form-bar]]:pt-[calc(3.5rem+env(safe-area-inset-top))]'
              : `fixed inset-0 ${layer} flex justify-center overflow-y-auto bg-scrim px-4 ${wide ? 'pt-[calc(8vh-1.25rem)] pb-[8vh]' : 'py-[8vh]'} max-lg:pt-4 max-lg:has-[[data-phone-form-bar]]:z-40 max-lg:has-[[data-phone-form-bar]]:bg-ground max-lg:has-[[data-phone-form-bar]]:px-0 max-lg:has-[[data-phone-form-bar]]:pt-16 max-lg:has-[[data-phone-form-bar]]:pb-0`
          }
        >
          <Dialog.Content
            aria-describedby={undefined}
            // Firefox does not bring a focused control in a tall layer into view.
            onFocus={(e) => {
              if (e.target instanceof HTMLElement) e.target.scrollIntoView({ block: 'nearest' })
            }}
            // Radix keeps plain Tab inside the layer; Safari's Option+Tab walks every control, and
            // it must wrap at the ends too.
            onKeyDown={(e) => {
              if (e.key !== 'Tab' || !e.altKey || e.ctrlKey || e.metaKey) return
              const all = [...e.currentTarget.querySelectorAll<HTMLElement>(TABBABLE)].filter(
                (el) => el.offsetParent !== null,
              )
              const first = all[0]
              const last = all.at(-1)
              if (!first || !last) return
              if (!e.shiftKey && document.activeElement === last) {
                e.preventDefault()
                first.focus()
              } else if (e.shiftKey && document.activeElement === first) {
                e.preventDefault()
                last.focus()
              }
            }}
            // Escape on the question is "Keep editing", as it is on a pane's. An editor's own Esc
            // (its `@` list, vim back to NORMAL) is done for it, and the layer stays.
            onEscapeKeyDown={(e) => {
              if (escapeInEditor()) return e.preventDefault()
              // A date field's open calendar closes first, by its own Esc.
              const at = e.target instanceof Element ? e.target : null
              if (at?.closest('[data-calendar-open]')) return e.preventDefault()
              if (!guard.asking) return
              e.preventDefault()
              guard.keep()
            }}
            // A menu opened inside the layer is portalled to <body>; pressing in it is not outside.
            onInteractOutside={(e) => {
              const target = e.target
              if (
                target instanceof Element &&
                target.closest('[data-radix-popper-content-wrapper]')
              ) {
                e.preventDefault()
              }
            }}
            onCloseAutoFocus={(e) => {
              e.preventDefault()
              // Someone else may own the keyboard by now (closing help and pressing `f` opens
              // search); only a focus that fell to <body> is ours to put back.
              giveBack(opener.current?.())
            }}
            onOpenAutoFocus={(e) => {
              // The box it was asked from has gone: what is there in its place has the focus now.
              if (!opener.current?.()) opener.current = openerNow()
              if (!initialFocus) return
              e.preventDefault()
              initialFocus.current?.focus()
            }}
            className={
              full
                ? 'flex min-h-0 w-full flex-col bg-float'
                : // One with a foot ends above the window's edge, and scrolls behind that foot.
                  `group/modal h-fit w-full rounded-container bg-float shadow-float lg:has-data-window-foot:max-h-full lg:has-data-window-foot:scroll-pb-24 lg:has-data-window-foot:overflow-y-auto max-lg:has-[[data-phone-form-bar]]:min-h-full max-lg:has-[[data-phone-form-bar]]:max-w-none max-lg:has-[[data-phone-form-bar]]:bg-ground max-lg:has-[[data-phone-form-bar]]:shadow-none ${wide ? 'max-w-[70rem]' : narrow ? 'max-w-lg' : picker ? 'max-w-[23.75rem]' : steps ? 'max-w-xl' : palette ? 'max-w-[58rem]' : 'max-w-reading'}`
            }
          >
            {palette || picker || steps ? (
              <Dialog.Title className="sr-only">{title}</Dialog.Title>
            ) : (
              // A form on a phone is a page: its bar says what it is.
              <div className="flex items-center justify-between border-b border-line px-5 py-3 max-lg:group-has-[[data-phone-form-bar]]/modal:sr-only">
                <Dialog.Title className="font-medium text-ink">{title}</Dialog.Title>
                {dismissLabel !== null && (
                  <Dialog.Close className={BUTTON.inline}>{dismissLabel}</Dialog.Close>
                )}
              </div>
            )}
            {(isHeld || (hasEnded && unsaved)) && (
              <div className="shrink-0 px-5 pt-4 empty:hidden">
                <OutOfTeamBox />
              </div>
            )}
            {guard.asking && (
              <div className="px-5 pt-4">
                <UnsavedAsk guard={guard} />
              </div>
            )}
            <CancelContext.Provider value={guard.leave}>{children}</CancelContext.Provider>
          </Dialog.Content>
        </Dialog.Overlay>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

const CancelContext = createContext<(discard: () => void) => void>((discard) => discard())

/**
 * The footer's Cancel in a layer: lets what was typed go, asking first when there is something to
 * lose. `discard` is what letting go does (forget the draft, close).
 */
export const useCancel = () => useContext(CancelContext)

/**
 * The leave guard's close half, for a layer that is not a route: `useUnsavedGuard` also holds the
 * router, and the router takes one blocker at a time, which the pane underneath may already hold.
 */
function useCloseGuard(unsaved: boolean, onClose: () => void): UnsavedGuard {
  const [asking, setAsking] = useState(false)
  const discarding = useRef(onClose)
  const focusOn = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (asking) focusOn.current?.focus()
  }, [asking])
  return {
    asking,
    leaving: false,
    focusOn,
    leave: (go) => {
      if (!unsaved) return go()
      discarding.current = go
      setAsking(true)
    },
    keep: () => setAsking(false),
    release: (go) => go(),
    discard: () => {
      setAsking(false)
      discarding.current()
    },
  }
}
