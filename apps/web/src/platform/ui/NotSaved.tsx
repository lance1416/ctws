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
  return (
    <div className="flex min-w-0 items-center gap-1 text-ui font-normal">
      <div id={id} role="alert" className="min-w-0 text-stop-t">
        <p className="flex min-w-0 items-center gap-1">
          <AlertIcon size={12} aria-hidden="true" className="shrink-0" />
          <span className="truncate" title={said}>
            {said}
          </span>
        </p>
        {why && <p className="wrap-anywhere">{why}</p>}
      </div>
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
    </div>
  )
}
