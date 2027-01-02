import type { ReactNode } from 'react'
import { PhoneFormBar } from './PhoneFormBar'
import { problemText } from '../http/api'
import { useOutOfTeam } from '../http/outOfTeam'
import { Button } from './Button'
import { useCancel } from './Modal'

/**
 * How a “new thing” dialog ends: the failure, then Cancel and the action, primary at the edge. The
 * fields scroll behind it. `--foot` is the padding of a form that has not the usual 4 under it.
 */
export function DialogFooter({
  submit,
  error = null,
  busy = false,
  disabled = false,
  onCancel,
  hint,
  title,
}: {
  submit: string
  /** Whatever the write failed with, or null. A dialog with its own wording passes nothing. */
  error?: unknown
  busy?: boolean
  disabled?: boolean
  /** What Cancel lets go of; it asks first when something was typed (the layer's `unsaved`). */
  onCancel: () => void
  /** A line on the left, opposite the buttons -- the new task dialog's keyboard chord. */
  hint?: ReactNode
  /** The dialog's name in a phone's bar, where its buttons go. */
  title?: string
}) {
  const cancel = useCancel()
  const isShut = useOutOfTeam() !== null || disabled || busy
  return (
    <div
      data-window-foot
      className="flex flex-col gap-3 max-lg:contents lg:sticky lg:bottom-0 lg:z-1 lg:last:-mb-(--foot,--spacing(4)) lg:bg-float lg:last:pb-(--foot,--spacing(4)) lg:shadow-[-4px_0_var(--color-float),4px_0_var(--color-float)]"
    >
      {error != null && (
        <p role="alert" className="text-ui text-stop-t">
          {problemText(error) ?? 'Couldn’t create it. Your answers are still here — try again.'}
        </p>
      )}
      {title && (
        <PhoneFormBar
          title={title}
          submit={submit}
          disabled={isShut}
          onCancel={() => cancel(onCancel)}
        />
      )}
      <div
        className={`flex flex-wrap items-center gap-2 border-t border-line pt-4 ${title ? 'max-lg:hidden' : ''}`}
      >
        {hint}
        <span className="ml-auto flex items-center gap-2">
          <Button look="secondary" onClick={() => cancel(onCancel)}>
            Cancel
          </Button>
          <Button look="primary" type="submit" disabled={isShut}>
            {submit}
          </Button>
        </span>
      </div>
    </div>
  )
}
