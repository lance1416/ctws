import * as Dialog from '@radix-ui/react-dialog'
import {
  useLayoutEffect,
  useRef,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type SyntheticEvent,
} from 'react'
import { LAYER } from './layers'
import { useUnder } from './useUnder'

/** What is pressed in it is not pressed in the row it opened from, a swiped one's included. */
const stop = (e: SyntheticEvent) => e.stopPropagation()

/**
 * A small panel under the button that opens it, or under the row the button is in, their right
 * edges in line: drawn over the page, so the block, list or pane it opens from does not cut it off.
 * Esc, a press outside and a second press of the button close it, and the focus goes back to the
 * button.
 */
export function Popover({
  title,
  titled = false,
  trigger,
  under,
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
        <Panel
          at={under ?? button}
          first={first}
          openAgain={() => openNow.current}
          onClosed={onClosed}
          className={className}
        >
          <Dialog.Title className={titled ? 'truncate text-ui font-medium text-ink' : 'sr-only'}>
            {title}
          </Dialog.Title>
          {children}
        </Panel>
      </Dialog.Portal>
    </Dialog.Root>
  )
}

function Panel({
  at,
  first,
  openAgain,
  onClosed,
  className,
  children,
}: {
  at: RefObject<HTMLElement | null>
  first: string | undefined
  openAgain: () => boolean
  onClosed: (() => boolean) | undefined
  className: string
  children: ReactNode
}) {
  const box = useUnder<HTMLDivElement>(at, true, { side: 'right' })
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
      onCloseAutoFocus={(e) => {
        // Told a moment after it closed: opened again since, the new one keeps the focus.
        if (openAgain() || onClosed?.()) e.preventDefault()
      }}
      onPointerDown={stop}
      onKeyDown={stop}
      className={`fixed top-0 left-0 ${LAYER.menu} max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-container bg-float shadow-float focus:outline-none ${className}`}
    >
      {children}
    </Dialog.Content>
  )
}
