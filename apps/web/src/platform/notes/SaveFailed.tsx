import { problemText } from '../http/api'
import { BUTTON } from '../ui/buttonStyles'

/** Under a note that could not be saved: why, and another try. */
export function SaveFailed({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (!error) return null
  return (
    <div className="flex items-center gap-2">
      <p role="alert" className="text-ui text-stop-t">
        {problemText(error) ?? 'Couldn’t save the note.'}
      </p>
      <button type="button" onClick={onRetry} className={BUTTON.inline}>
        Retry
      </button>
    </div>
  )
}
