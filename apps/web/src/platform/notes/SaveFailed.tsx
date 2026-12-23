import { ApiError } from '../http/api'
import { refusalText } from '../http/retry'
import { type DraftState, overBy, TooLongError } from './noteDrafts'
import { BUTTON } from '../ui/buttonStyles'

/**
 * Under a note that could not be saved: why, in the app's words (offline, or what the server refused),
 * and another try, unless none could save it.
 */
export function SaveFailed({ state, onRetry }: { state: DraftState; onRetry: () => void }) {
  const why = saveFailedText(state)
  if (!why) return null
  return (
    <div className="flex items-center gap-2">
      <p role="alert" className="text-ui text-stop-t">
        {why}
      </p>
      {canRetry(state) && (
        <button type="button" onClick={onRetry} className={BUTTON.inline}>
          Retry
        </button>
      )}
    </div>
  )
}

/**
 * Whether another try could save it: not what was deleted elsewhere since it was opened, nor a text
 * that is too long.
 */
export const canRetry = ({ id, error }: DraftState): boolean =>
  !(error instanceof TooLongError) &&
  !(id !== null && error instanceof ApiError && error.status === 404)

/**
 * Why a note was not saved: by how much it is too long, the server's own refusal, or offline, else
 * that it was not. Null when it is no longer too long: it is about to be sent.
 */
export function saveFailedText(state: DraftState): string | null {
  const { error } = state
  if (!error) return null
  if (!(error instanceof TooLongError)) return refusalText(error) ?? 'Couldn’t save the note.'
  const over = overBy(state)
  if (over === 0) return null
  return `Too long to save. Remove ${over.toLocaleString('en-US')} ${over === 1 ? 'character' : 'characters'}.`
}
