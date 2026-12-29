import { OFFLINE_WHY } from '../http/online'
import { BUTTON, GATED, ICON_BUTTON } from './buttonStyles'
import { AlertIcon, CloseIcon } from './icons'

/**
 * Under a value written in place that the server does not have, which is shown as it was: what was
 * written, and another try. It stays until that is saved, written again or closed.
 */
export function NotSaved({
  id,
  label,
  words,
  offline,
  why,
  onRetry,
  onClose,
}: {
  id?: string
  /** The value's name, "Website". */
  label: string
  words: string
  offline: boolean
  /** Why it was refused, in words. */
  why?: string | null
  /** Null when sending the same again cannot save it. */
  onRetry: (() => void) | null
  onClose: () => void
}) {
  const said = `${offline ? 'Not saved, you’re offline' : 'Not saved'}: ${words}`
  // What was written is said whole: where it does not fit, the presses go under it.
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-1 text-ui font-normal">
      <div id={id} role="alert" className="min-w-0 text-stop-t">
        <p className="flex min-w-0 items-start gap-1">
          <AlertIcon size={12} aria-hidden="true" className="mt-1 shrink-0" />
          <span className="min-w-0 wrap-anywhere">{said}</span>
        </p>
        {why && <p className="wrap-anywhere">{why}</p>}
      </div>
      <span className="flex shrink-0 items-center gap-1">
        {onRetry && (
          <button
            type="button"
            aria-label={`Retry saving ${label}`}
            {...(offline ? { 'aria-disabled': true, title: OFFLINE_WHY } : {})}
            onClick={() => {
              if (!offline) onRetry()
            }}
            className={`${BUTTON.inline} ${GATED} shrink-0`}
          >
            Retry
          </button>
        )}
        <button
          type="button"
          aria-label={`Discard the unsaved ${label}`}
          onClick={onClose}
          className={ICON_BUTTON}
        >
          <CloseIcon size={14} aria-hidden="true" />
        </button>
      </span>
    </div>
  )
}
