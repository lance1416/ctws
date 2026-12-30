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
  elsewhere = false,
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
  /** Changed somewhere else too, and shown over this as it is there: sent again, this replaces it. */
  elsewhere?: boolean
  /** Null when sending the same again cannot save it. */
  onRetry: (() => void) | null
  onClose: () => void
}) {
  const said = `${offline ? 'Not saved, you’re offline' : 'Not saved'}: ${words}`
  // What was written is said whole: where it does not fit, the presses go under it, their words
  // on the same edge.
  return (
    <div className="flex min-w-0 flex-wrap items-center pl-4 text-ui font-normal">
      <div id={id} role="alert" className="mr-3 min-w-0 text-stop-t">
        <p className="relative min-w-0 wrap-anywhere whitespace-pre-line">
          <AlertIcon size={12} aria-hidden="true" className="absolute top-1 -left-4" />
          {said}
        </p>
        {why && <p className="wrap-anywhere">{why}</p>}
        {elsewhere && (
          <p className="mt-1">
            This was also changed somewhere else. Save again to keep what you typed.
          </p>
        )}
      </div>
      <span className="-ml-2 flex shrink-0 items-center gap-1">
        {onRetry && (
          <button
            type="button"
            aria-label={elsewhere ? `Save again: ${label}` : `Try again to save ${label}`}
            {...(offline ? { 'aria-disabled': true, title: OFFLINE_WHY } : {})}
            onClick={() => {
              if (!offline) onRetry()
            }}
            className={`${BUTTON.inline} ${GATED} shrink-0`}
          >
            {elsewhere ? 'Save again' : 'Try again'}
          </button>
        )}
        <button
          type="button"
          aria-label={`Discard the change to ${label}`}
          onClick={onClose}
          className={ICON_BUTTON}
        >
          <CloseIcon size={14} aria-hidden="true" />
        </button>
      </span>
    </div>
  )
}
