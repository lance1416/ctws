import * as Dialog from '@radix-ui/react-dialog'
import {
  useEffect,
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

const CONTROLS = 'a[href], button, input, select, textarea, [tabindex], [contenteditable=true]'

/**
 * The first control in it, or the last. Safari passes over the buttons at Tab, so there the way on
 * from the last text box is out of the panel, not to what is after it in the panel.
 */
function goRound(panel: HTMLElement | null, back: boolean) {
  const controls = [...(panel?.querySelectorAll<HTMLElement>(CONTROLS) ?? [])].filter(
    (el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.checkVisibility(),
  )
  controls.at(back ? -1 : 0)?.focus()
}

/**
 * A small panel under the button that opens it, or under the row the button is in, their right
 * edges in line unless `side` says left: drawn over the page, so the block, list or pane it opens from does not cut it off.
 * Esc, a press outside and a second press of the button close it, and the focus goes back to the
 * button; from a press outside, only on a phone. Tab out of it closes it too, unless it `holdsTab`.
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
  holdsTab = false,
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
  /** What is typed in it could be lost: Tab goes round in it and never closes it. */
  holdsTab?: boolean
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
          holdsTab={holdsTab}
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
  holdsTab,
  className,
  children,
}: {
  at: RefObject<HTMLElement | null>
  side: 'left' | 'right'
  button: RefObject<HTMLButtonElement | null>
  first: string | undefined
  openAgain: () => boolean
  onClosed: (() => boolean) | undefined
  holdsTab: boolean
  className: string
  children: ReactNode
}) {
  const phone = usePhone()
  const outside = useRef(false)
  const box = useUnder<HTMLDivElement>(at, true, { side })
  /** The way Tab last went, until something else is pressed. */
  const tab = useRef<'on' | 'back' | null>(null)
  /** The focus was in it, or in what opened from it, until now. */
  const hadFocus = useRef(false)
  useEffect(() => {
    if (!holdsTab) return
    const onKey = (e: KeyboardEvent) => {
      tab.current = e.key === 'Tab' ? (e.shiftKey ? 'back' : 'on') : null
    }
    const onPress = () => {
      tab.current = null
    }
    document.addEventListener('keydown', onKey, true)
    document.addEventListener('pointerdown', onPress, true)
    return () => {
      document.removeEventListener('keydown', onKey, true)
      document.removeEventListener('pointerdown', onPress, true)
    }
  }, [holdsTab])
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
      onEscapeKeyDown={(e) => {
        // A date field's open calendar closes first, by its own Esc, and so does a box's list of
        // matches: a panel that is itself such a list has no other Esc.
        const el = e.target instanceof Element ? e.target : null
        const isListed = holdsTab && el?.closest('[role="combobox"][aria-expanded="true"]')
        if (isListed || box.current?.querySelector('[data-calendar-open]')) e.preventDefault()
      }}
      // Told of what opened from it too, a list drawn elsewhere: its focus is this window's.
      onFocusCapture={() => {
        hadFocus.current = true
      }}
      onFocusOutside={(e) => {
        const way = tab.current
        const had = hadFocus.current
        hadFocus.current = false
        // Another window over the page had the focus: Tab is that one's.
        if (way === null || !had) return
        e.preventDefault()
        tab.current = null
        goRound(box.current, way === 'back')
      }}
      onInteractOutside={(e) => {
        if (!e.defaultPrevented) outside.current = true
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
