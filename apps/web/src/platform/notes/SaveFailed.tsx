import { useAccessEnded } from '../http/access'
import { ApiError, isOtherAccount, OutdatedPageError } from '../http/api'
import { isOffline, NoAnswerError } from '../http/online'
import { useOutOfTeam } from '../http/outOfTeam'
import { refusalText } from '../http/retry'
import { type DraftState, NoteDeletedError, overBy, savingWords, TooLongError } from './noteDrafts'
import { BUTTON } from '../ui/buttonStyles'

/**
 * Under a note that could not be saved: why, in the app's words (offline, or what the server refused),
 * and another try, unless none could save it.
 */
export function SaveFailed({ state, onRetry }: { state: DraftState; onRetry: () => void }) {
  const isSaid = useSaidAbove()
  const why = saveFailedText(state)
  if (!why || isSaid) return null
  return (
    <div className="flex items-center gap-2">
      <p role="alert" className="text-ui text-stop-t">
        {why}
      </p>
      {canRetry(state) && (
        <button type="button" onClick={onRetry} className={BUTTON.inline}>
          Try again
        </button>
      )}
    </div>
  )
}

/** Whether the line over the page says why nothing is saved, and what can be done. */
function useSaidAbove(): boolean {
  const isOut = useOutOfTeam() !== null
  return useAccessEnded() || isOut
}

/** How the saving of a note goes, beside what else is said of it. */
export function SavingSays({ state }: { state: DraftState }) {
  const isSaid = useSaidAbove()
  return isSaid && state.error ? (
    <span className="text-warn-t not-italic">Not saved</span>
  ) : (
    savingWords(state)
  )
}

/**
 * Whether another try could save it: not what was deleted elsewhere since it was opened, nor a text
 * that is too long.
 */
export const canRetry = ({ id, error }: DraftState): boolean =>
  !(error instanceof TooLongError) &&
  !(error instanceof NoteDeletedError) &&
  !(id !== null && error instanceof ApiError && error.status === 404)

/**
 * The same, said away from the note: which note it is, for its reason is on its own page. What no
 * other try could change, and what is not about the note alone, still says why.
 */
export function saveFailedAway(state: DraftState): string | null {
  const { error, text } = state
  const itself =
    canRetry(state) &&
    !(error instanceof OutdatedPageError) &&
    !(error instanceof NoAnswerError && isOffline()) &&
    !isOtherAccount(error)
  if (!error || !itself) return saveFailedText(state)
  return `Couldn’t save ${text.title.trim() || 'your note'}`
}

/**
 * Why a note was not saved: it was deleted, by how much it is too long, the server's own refusal, or
 * offline, else that it was not. Null when it is no longer too long: it is about to be sent.
 */
export function saveFailedText(state: DraftState): string | null {
  const { error } = state
  if (!error) return null
  if (error instanceof NoteDeletedError) return 'This note was deleted. Your words aren’t saved.'
  if (!(error instanceof TooLongError)) return refusalText(error) ?? 'Couldn’t save the note.'
  const over = overBy(state)
  if (over === 0) return null
  return `Too long to save. Remove ${over.toLocaleString('en-US')} ${over === 1 ? 'character' : 'characters'}.`
}
