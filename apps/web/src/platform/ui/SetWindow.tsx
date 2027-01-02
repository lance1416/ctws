import { useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react'
import { Button } from './Button'
import { Popover } from './Popover'

/**
 * Values that hang together, changed at once in a small window under what shows them: Set, or Enter
 * in a field, saves them; Cancel, Esc and a press outside leave them as they were. Tab stays in it.
 */
export function SetWindow({
  title,
  untitled = false,
  trigger,
  under,
  side = 'left',
  canSet = true,
  first,
  onSet,
  open = true,
  onOpen,
  onClose,
  className = 'w-80',
  children,
}: {
  title: string
  /** Its title is said and not drawn: what it stands under has it. */
  untitled?: boolean
  /** What it stands under: the value as it reads, or the button that opened it. */
  trigger: ReactElement
  /** What it opens under, where that is not the trigger. */
  under?: RefObject<HTMLElement | null> | undefined
  /** Which edges are in line. */
  side?: 'left' | 'right'
  /** What is in the fields can be saved. */
  canSet?: boolean
  /** A selector for the field that takes the focus, when that is not the first thing in it. */
  first?: string
  /** What takes a while holds the window until it is done; refused, the window stays and says why. */
  onSet: () => void | Promise<unknown>
  /** For one that stays with its button, which opens it. */
  open?: boolean
  onOpen?: () => void
  /** Closed, after Set too. */
  onClose: () => void
  className?: string
  children: ReactNode
}) {
  const [isSetting, setSetting] = useState(false)
  // Asked at a press, which can come before the button is drawn as disabled.
  const setting = useRef(false)
  const close = () => {
    if (!setting.current) onClose()
  }
  return (
    <Popover
      title={title}
      titled={!untitled}
      trigger={trigger}
      side={side}
      {...(under && { under })}
      open={open}
      holdsTab
      setOpen={(open) => {
        if (open) onOpen?.()
        else close()
      }}
      first={first ?? 'form input, form button, form textarea'}
      className={`max-w-[calc(100vw-1.5rem)] p-3 ${className}`}
    >
      <form
        aria-label={title}
        onSubmit={(e) => {
          e.preventDefault()
          e.stopPropagation()
          // A day or a time that could not be read stays in its box, which says why.
          const isUnread = e.currentTarget.querySelector('[data-unread], [aria-invalid="true"]')
          if (!canSet || isUnread || setting.current) return
          const going = onSet()
          if (!going) return onClose()
          const settled = () => {
            setting.current = false
            setSetting(false)
          }
          setting.current = true
          setSetting(true)
          going.then(() => {
            settled()
            onClose()
          }, settled)
        }}
        className={`flex flex-col gap-3 ${untitled ? '' : 'mt-2.5'}`}
      >
        {children}
        <div className="flex justify-end gap-2">
          <Button look="quiet" onClick={close} disabled={isSetting}>
            Cancel
          </Button>
          <Button look="primary" type="submit" disabled={!canSet || isSetting}>
            Set
          </Button>
        </div>
      </form>
    </Popover>
  )
}
