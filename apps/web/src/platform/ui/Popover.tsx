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

/** Between what it opens from and it, and between it and the window's edges. */
const GAP = 6
const EDGE = 8

/** What is pressed in it is not pressed in the row it opened from, a swiped one's included. */
const stop = (e: SyntheticEvent) => e.stopPropagation()

/**
 * A small panel under the button that opens it, or under the row the button is in, their right
 * edges in line: drawn over the page, so the block, list or pane it opens from does not cut it off.
 * Below where there is room, else above, and always whole in the window. Esc, a press outside and
 * a second press of the button close it, and the focus goes back to the button.
 */
export function Popover({
  title,
  titled = false,
  trigger,
  under,
  open,
  setOpen,
  first,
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
  className?: string
  children: ReactNode
}) {
  const button = useRef<HTMLButtonElement>(null)
  return (
    // Not modal: the page is still there to be pressed.
    <Dialog.Root open={open} onOpenChange={setOpen} modal={false}>
      <Dialog.Trigger ref={button} asChild>
        {trigger}
      </Dialog.Trigger>
      <Dialog.Portal>
        <Panel at={under ?? button} first={first} className={className}>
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
  className,
  children,
}: {
  at: RefObject<HTMLElement | null>
  first: string | undefined
  className: string
  children: ReactNode
}) {
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    const place = () => {
      const from = at.current?.getBoundingClientRect()
      if (!from) return
      const { width, height } = el.getBoundingClientRect()
      const below = from.bottom + GAP
      const above = from.top - GAP - height
      const lowest = window.innerHeight - EDGE - height
      const furthest = document.documentElement.clientWidth - EDGE - width
      const top = below <= lowest ? below : above >= EDGE ? above : lowest
      el.style.top = `${Math.max(EDGE, Math.min(top, lowest))}px`
      el.style.left = `${Math.max(EDGE, Math.min(from.right - width, furthest))}px`
    }
    place()
    // What it holds can grow (a month of six weeks), and the page can move under it.
    const sized = new ResizeObserver(place)
    sized.observe(el)
    window.addEventListener('resize', place)
    window.addEventListener('scroll', place, true)
    return () => {
      sized.disconnect()
      window.removeEventListener('resize', place)
      window.removeEventListener('scroll', place, true)
    }
  }, [at])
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
      onPointerDown={stop}
      onKeyDown={stop}
      className={`fixed top-0 left-0 ${LAYER.menu} max-h-[calc(100dvh-1rem)] overflow-y-auto rounded-container bg-float shadow-float focus:outline-none ${className}`}
    >
      {children}
    </Dialog.Content>
  )
}
