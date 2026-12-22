import { refusalText } from '../http/retry'
import { BUTTON } from '../ui/buttonStyles'

/**
 * Under a note that could not be saved: why, in the app's words (offline, or what the server refused),
 * and another try.
 */
export function SaveFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (!error) return null
  return (
    <div className="flex items-center gap-2">
      <p role="alert" className="text-ui text-stop-t">
        {saveFailedText(error)}
      </p>
      <button type="button" onClick={onRetry} className={BUTTON.inline}>
        Retry
      </button>
    </div>
  )
}

/** Why a note was not saved: the server's own refusal, or offline, else that it was not. */
export const saveFailedText = (error: unknown): string =>
  refusalText(error) ?? 'Couldn’t save the note.'
