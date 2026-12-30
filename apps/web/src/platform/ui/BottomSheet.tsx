import * as Dialog from '@radix-ui/react-dialog'
import { useContext, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import { enterOverlay, exitOverlay } from '../keyboard/overlayState'
import { giveBack, openerNow, sheetOpenedBy } from './opener'
import { isOwnPress } from './ownPress'
import { InPopover, LAYER } from './layers'
import { CloseIcon } from './icons'
import { ICON_BUTTON } from './buttonStyles'

/** How far the bar is pulled down before letting go closes the sheet. */
const CLOSE_AFTER_PX = 80

/**
 * A sheet from the foot, the phone's way to show what the desk shows beside or over a page.
 * `full` takes the whole screen but the status bar. Pulling the head down closes it.
 */
export function BottomSheet({
  title,
  onClose,
  full = false,
  initialFocus,
  head = true,
  close = true,
  about,
  aboutBeside = false,
  onClosed,
  children,
}: {
  title: string
  onClose: () => void
  full?: boolean
  initialFocus?: RefObject<HTMLElement | null>
  /** The title row; a sheet whose body draws its own head (a picker's box) leaves it out. */
  head?: boolean
  /** The ×; a confirmation leaves it out, its own Cancel full width under it. */
  close?: boolean
  /** A line under the title, muted and cut to fit: what the sheet is about ("Move to" what). */
  about?: ReactNode
  /** It is short, and stands after the title on its line. */
  aboutBeside?: boolean
  /**
   * Puts the focus where it goes once the sheet has closed; else it goes to what opened it, but
   * for `true`: what takes it is still to come.
   */
  onClosed?: () => boolean | void
  children: ReactNode
}) {
  const panel = useRef<HTMLDivElement>(null)
  // What had the focus as it was drawn, before the sheet takes it: the button that opened it.
  const [opener, setOpener] = useState(() => openerNow())
  const grab = usePullToClose(panel, onClose)
  const layer = useContext(InPopover) ? LAYER.menu : LAYER.cover
  // The document's single keys stand down while it is up, as under any layer.
  useEffect(() => {
    enterOverlay()
    return exitOverlay
  }, [])
  return (
    <Dialog.Root
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className={`fixed inset-0 ${layer} bg-scrim`} />
        <Dialog.Content
          ref={(el) => {
            panel.current = el
            sheetOpenedBy(el, opener)
          }}
          aria-describedby={undefined}
          onOpenAutoFocus={(e) => {
            // The box it was asked from has gone: what is there in its place has the focus now.
            if (!opener()) setOpener(() => openerNow())
            if (!initialFocus) return
            e.preventDefault()
            initialFocus.current?.focus()
          }}
          onCloseAutoFocus={() => {
            if (onClosed?.() === true) return
            // Not into a field, which would bring the phone's keyboard up; and the page stays
            // where a press in the sheet took it, the button out of sight or not.
            const el = opener()
            if (el instanceof HTMLButtonElement) giveBack(el)
          }}
          data-bottom-sheet
          className={`fixed inset-x-0 bottom-0 ${layer} flex flex-col rounded-t-phone-sheet bg-float pb-[env(safe-area-inset-bottom)] shadow-float ${
            full ? 'top-[env(safe-area-inset-top)] min-h-0' : 'max-h-[92dvh]'
          }`}
        >
          <div {...grab} className="flex shrink-0 touch-none justify-center pt-2 pb-1">
            <span aria-hidden="true" className="h-1 w-9 rounded-full bg-line-strong" />
          </div>
          {head ? (
            <div
              {...grab}
              className="flex min-h-11 shrink-0 touch-none items-center gap-2 px-4 py-2"
            >
              <span
                className={`flex min-w-0 flex-1 ${aboutBeside ? 'items-baseline gap-2' : 'flex-col'}`}
              >
                <Dialog.Title
                  className={`line-clamp-2 text-subject text-ink ${aboutBeside ? 'shrink-0' : ''}`}
                >
                  {title}
                </Dialog.Title>
                {about && <span className="truncate text-ui text-muted">{about}</span>}
              </span>
              {close && (
                <Dialog.Close aria-label="Close" className={ICON_BUTTON}>
                  <CloseIcon size={18} aria-hidden="true" />
                </Dialog.Close>
              )}
            </div>
          ) : (
            <Dialog.Title className="sr-only">{title}</Dialog.Title>
          )}
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

/**
 * A sheet's head pulled down: the sheet follows the finger, and lets go past CLOSE_AFTER_PX to
 * close, else springs back. Spread on the part that is held (its bar).
 */
export function usePullToClose(panel: RefObject<HTMLElement | null>, onClose: () => void) {
  const pull = useRef<{ from: number; by: number } | null>(null)
  return {
    onPointerDown: (e: React.PointerEvent) => {
      // A press on a control in the bar is that control's.
      if (!isOwnPress(e) || (e.target as HTMLElement).closest('button, a')) return
      pull.current = { from: e.clientY, by: 0 }
      e.currentTarget.setPointerCapture(e.pointerId)
    },
    onPointerMove: (e: React.PointerEvent) => {
      if (!pull.current || !panel.current) return
      pull.current.by = Math.max(0, e.clientY - pull.current.from)
      panel.current.style.transform = `translateY(${pull.current.by}px)`
    },
    onPointerUp: () => {
      if (!pull.current) return
      const by = pull.current.by
      pull.current = null
      if (by > CLOSE_AFTER_PX) onClose()
      else if (panel.current) panel.current.style.transform = ''
    },
    // The browser took the gesture (iOS Safari scrolling the page): the sheet goes back, not
    // left hanging where the finger was.
    onPointerCancel: () => {
      pull.current = null
      if (panel.current) panel.current.style.transform = ''
    },
  }
}
