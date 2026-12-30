import type { ReactElement, ReactNode, RefObject } from 'react'
import { Button } from './Button'
import { Popover } from './Popover'

/**
 * Values that hang together, changed at once in a small window under what shows them: Set, or Enter
 * in a field, saves them; Cancel, Esc and a press outside leave them as they were.
 */
export function SetWindow({
  title,
  trigger,
  under,
  side = 'left',
  canSet = true,
  first,
  onSet,
  onClose,
  className = 'w-80',
  children,
}: {
  title: string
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
  onSet: () => void
  /** Closed, after Set too. */
  onClose: () => void
  className?: string
  children: ReactNode
}) {
  return (
    <Popover
      title={title}
      titled
      trigger={trigger}
      side={side}
      {...(under && { under })}
      open
      setOpen={(open) => {
        if (!open) onClose()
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
          if (!canSet || isUnread) return
          onSet()
          onClose()
        }}
        className="mt-2.5 flex flex-col gap-3"
      >
        {children}
        <div className="flex justify-end gap-2">
          <Button look="quiet" onClick={onClose}>
            Cancel
          </Button>
          <Button look="primary" type="submit" disabled={!canSet}>
            Set
          </Button>
        </div>
      </form>
    </Popover>
  )
}
