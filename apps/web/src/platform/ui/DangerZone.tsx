import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react'
import { BUTTON } from './buttonStyles'
import { DeleteConfirm } from './DeleteConfirm'
import { OneLine } from './OneLine'

/**
 * Where a thing is destroyed from: last on its surface, apart from the rest; it always asks, once.
 */
export function DangerZone({ children }: { children: ReactNode }) {
  return (
    // `mt-auto`, not `sticky`: in a flex column it drops to the floor of a short surface and
    // follows the last line of a long one. `pt-6` is the minimum gap once the margin collapses.
    <div data-stop-zone className="mt-auto pt-6">
      <div className="border-t border-line py-3">{children}</div>
    </div>
  )
}

/** The trigger and its question in one place. The question is drawn over the page. */
export function DangerAction({
  label,
  message,
  confirmLabel,
  busy = false,
  onAsk,
  onConfirm,
  confirm,
  back,
  also,
}: {
  label: string
  /** The question, naming what goes. Null while it is still being counted. */
  message: string | null
  /** The accessible name of the confirm button, e.g. “Confirm deleting this task”. */
  confirmLabel: string
  busy?: boolean
  /** Run when the question opens, for a count that is too expensive to fetch on every render. */
  onAsk?: (() => void) | undefined
  onConfirm: () => void
  /** The two answers' words, when the thing is not deleted (`DeleteConfirm`). */
  confirm?: string | undefined
  back?: string | undefined
  /** A second way to destroy, offered beside the first (`DeleteConfirm`). */
  also?: { label: string; onConfirm: () => void } | undefined
}) {
  const [asking, setAsking] = useState(false)
  const trigger = useRef<HTMLButtonElement>(null)
  const returning = useRef(false)

  const close = () => {
    returning.current = true
    setAsking(false)
  }

  useLayoutEffect(() => {
    // Backing out puts the keyboard back on the control that asked, not on <body>.
    if (asking || !returning.current) return
    returning.current = false
    trigger.current?.focus({ preventScroll: true })
  }, [asking])

  // Escape cancels; `preventDefault` keeps an enclosing pane open.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (!asking || e.key !== 'Escape') return
    e.preventDefault()
    close()
  }

  return (
    <div onKeyDown={onKeyDown}>
      <button
        ref={trigger}
        type="button"
        onClick={() => {
          onAsk?.()
          setAsking(true)
        }}
        className={`${BUTTON.destructive} max-w-full`}
      >
        <OneLine>{label}</OneLine>
      </button>
      {asking && (
        <DeleteConfirm
          label={confirmLabel}
          message={message ?? `${label}…`}
          busy={busy || message === null}
          // The question closes as it is answered: a refusal is said on the page, beside the
          // control that asked, and a delete that goes through leaves the page anyway.
          onConfirm={() => {
            onConfirm()
            close()
          }}
          onCancel={close}
          confirm={confirm}
          back={back}
          also={
            also && {
              label: also.label,
              onConfirm: () => {
                also.onConfirm()
                close()
              },
            }
          }
        />
      )}
    </div>
  )
}
