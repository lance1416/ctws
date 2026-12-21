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
import { LAYER } from './layers'
import { UnsavedAsk } from './UnsavedAsk'
import { usePhone } from './phone'
import type { UnsavedGuard } from './unsavedGuard'

/**
 * The control last pressed with a pointer. Safari on macOS does not focus a button that is
 * clicked, so a layer opened by a click would find <body> focused and have nothing to give focus
 * back to; the press itself says where it came from.
 */
let pressed: { el: Element; at: number } | null = null
if (typeof document !== 'undefined')
  document.addEventListener(
    'pointerdown',
    (e) => {
      const el =
        e.target instanceof Element ? e.target.closest('button, a[href], [role="button"]') : null
      pressed = el ? { el, at: performance.now() } : null
    },
    true,
  )

/** What opened a layer: the focused control, or the one just pressed when focus stayed on <body>. */
function openerNow(): Element | null {
  const active = document.activeElement
  if (active && active !== document.body) return active
  return pressed && performance.now() - pressed.at < 1000 ? pressed.el : active
}

const TABBABLE =
  'a[href], button:not([disabled]), input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])'

/**
 * A modal layer on Radix's Dialog: focus trap, Escape and press-outside are Radix's, the look is
 * ours. The detail pane is not one of these: it has to coexist with the list it opened from.
 */
export function Modal({
  title,
  onClose,
  initialFocus,
  dismissLabel = 'Close',
  unsaved = false,
  palette = false,
  wide = false,
  narrow = false,
  picker = false,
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
  children: ReactNode
}) {
  // These layers have no trigger element (`?` and `n` are keys), so the opener is captured during
  // render, before Radix moves focus into the panel, and focus goes back to it on close.
  const opener = useRef<Element | null>(null)
  if (opener.current === null) opener.current = openerNow()

  // The document-level single keys (`/`, `f`, `?`, the `g` chords) stand down under a layer.
  useEffect(() => {
    enterOverlay()
    return exitOverlay
  }, [])

  const guard = useCloseGuard(unsaved, onClose)
  // On a phone a picker or search takes the whole screen, over a sheet it came from.
  const full = usePhone() && (picker || (palette && !narrow))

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
              ? 'fixed inset-0 z-40 flex bg-float pt-[env(safe-area-inset-top)]'
              : `fixed inset-0 ${LAYER.pane} flex justify-center overflow-y-auto bg-scrim px-4 ${wide ? 'pt-[calc(8vh-1.25rem)] pb-[8vh]' : 'py-[8vh]'} max-lg:pt-4 max-lg:has-[[data-phone-form-bar]]:bg-ground max-lg:has-[[data-phone-form-bar]]:px-0 max-lg:has-[[data-phone-form-bar]]:pt-16 max-lg:has-[[data-phone-form-bar]]:pb-0`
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
              if (document.activeElement && document.activeElement !== document.body) return
              const el = opener.current
              if (el instanceof HTMLElement && el.isConnected) el.focus()
            }}
            onOpenAutoFocus={
              initialFocus &&
              ((e) => {
                e.preventDefault()
                initialFocus.current?.focus()
              })
            }
            className={
              full
                ? 'flex min-h-0 w-full flex-col bg-float'
                : `group/modal h-fit w-full rounded-container bg-float shadow-float max-lg:has-[[data-phone-form-bar]]:min-h-full max-lg:has-[[data-phone-form-bar]]:max-w-none max-lg:has-[[data-phone-form-bar]]:bg-ground max-lg:has-[[data-phone-form-bar]]:shadow-none ${wide ? 'max-w-[70rem]' : narrow ? 'max-w-lg' : picker ? 'max-w-[23.75rem]' : palette ? 'max-w-[58rem]' : 'max-w-reading'}`
            }
          >
            {palette || picker ? (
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
