import { ApiError } from '../http/api'
import { refusalText } from '../http/retry'
import type { DraftState } from './noteDrafts'
import { BUTTON } from '../ui/buttonStyles'

/**
 * Under a note that could not be saved: why, in the app's words (offline, or what the server refused),
 * and another try, unless what it was written in is gone.
 */
export function SaveFailed({
  state,
  onRetry,
}: {
  state: Pick<DraftState, 'id' | 'error'>
  onRetry: () => void
}) {
  if (!state.error) return null
  return (
    <div className="flex items-center gap-2">
      <p role="alert" className="text-ui text-stop-t">
        {saveFailedText(state.error)}
      </p>
      {!isGone(state) && (
        <button type="button" onClick={onRetry} className={BUTTON.inline}>
          Retry
        </button>
      )}
    </div>
  )
}

/** Deleted elsewhere since it was opened: no other try can save it. */
export const isGone = ({ id, error }: Pick<DraftState, 'id' | 'error'>): boolean =>
  id !== null && error instanceof ApiError && error.status === 404

/** Why a note was not saved: the server's own refusal, or offline, else that it was not. */
export const saveFailedText = (error: unknown): string =>
  refusalText(error) ?? 'Couldn’t save the note.'
