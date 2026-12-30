import * as Dialog from '@radix-ui/react-dialog'
import {
  useLayoutEffect,
  useRef,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from 'react'
import { InPopover, LAYER } from './layers'
import { giveBack } from './opener'
import { usePhone } from './phone'
import { PhoneCover } from './PhoneCover'
import { useUnder } from './useUnder'

/** What is pressed in it is not pressed in the row it opened from, a swiped one's included. */
const stop = (e: SyntheticEvent) => e.stopPropagation()

/**
 * A small panel under the button that opens it, or under the row the button is in, their right
 * edges in line unless `side` says left: drawn over the page, so the block, list or pane it opens from does not cut it off.
 * Esc, a press outside and a second press of the button close it, and the focus goes back to the
 * button; from a press outside, only on a phone.
 */
export function Popover({
  title,
  titled = false,
  trigger,
  under,
  side = 'right',
  open,
  setOpen,
  first,
  onClosed,
  className = '',
  children,
}: {
  /** Its name, for a screen reader; with `titled`, at its top too. */
  title: string
  titled?: boolean
  /** The button; a press it has prevented does not open it. */
  trigger: ReactElement
  /** What it opens under, when that is more than the button. */
  under?: RefObject<HTMLElement | null>
  /** Which edges are in line. */
  side?: 'left' | 'right'
  open: boolean
  setOpen: (open: boolean) => void
  /** A selector for what takes the focus, when that is not the first thing in it. */
  first?: string
  /** Where the focus goes as it closes, when what opened it goes with it; true once it has gone. */
  onClosed?: () => boolean
  className?: string
  children: ReactNode
}) {
  const button = useRef<HTMLButtonElement>(null)
  const openNow = useRef(false)
  useLayoutEffect(() => {
    openNow.current = open
    return () => {
      openNow.current = false
    }
  }, [open])
  return (
    // Not modal: the page is still there to be pressed.
    <Dialog.Root open={open} onOpenChange={setOpen} modal={false}>
      <Dialog.Trigger ref={button} asChild>
        {trigger}
      </Dialog.Trigger>
      <Dialog.Portal>
        {/* Closed from here: a dialog waits for a press's click, which a touch on the cover lacks. */}
        {open && <PhoneCover onPress={() => setOpen(false)} />}
        <Panel
          at={under ?? button}
          side={side}
          button={button}
          first={first}
          openAgain={() => openNow.current}
          onClosed={onClosed}
          className={className}
        >
          <Dialog.Title className={titled ? 'truncate text-ui font-medium text-ink' : 'sr-only'}>
            {title}
          </Dialog.Title>
          <InPopover.Provider value>{children}</InPopover.Provider>
        </Panel>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Panel({
  at,
  side,
  button,
  first,
  openAgain,
  onClosed,
  className,
  children,
}: {
  at: RefObject<HTMLElement | null>
  side: 'left' | 'right'
  button: RefObject<HTMLButtonElement | null>
  first: string | undefined
  openAgain: () => boolean
  onClosed: (() => boolean) | undefined
  className: string
  children: ReactNode
}) {
  const phone = usePhone()
  const outside = useRef(false)
  const box = useUnder<HTMLDivElement>(at, true, { side })
  return (
    <Dialog.Content
      ref={box}
      aria-describedby={undefined}
      onOpenAutoFocus={(e) => {
        const to = first && box.current?.querySelector<HTMLElement>(first)
        if (!to) return
        e.preventDefault()
        to.focus()
      }}
      onInteractOutside={() => {
        outside.current = true
      }}
      onCloseAutoFocus={(e) => {
        const pressedOutside = outside.current
        outside.current = false
        // Told a moment after it closed: opened again since, the new one keeps the focus.
        if (openAgain() || onClosed?.()) return e.preventDefault()
        if (pressedOutside && phone) giveBack(button.current)
      }}
      onPointerDown={stop}
      onKeyDown={stop}
      className={`fixed top-0 left-0 ${LAYER.menu} max-h-(--room) overflow-y-auto rounded-container bg-float shadow-float focus:outline-none ${className}`}
    >
      {children}
    </Dialog.Content>
  )
}
