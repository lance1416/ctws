import { type DraftState, type Written, savingWords } from '../../platform/notes/noteDrafts'
import { useNoteDraft, useNoteDrafts } from '../notes'

/** A thing's notes as they are written, and how their saving goes. */
export type HeldNotes = {
  text: string
  says: ReturnType<typeof savingWords>
  state: DraftState
  change: (next: string) => void
  retry: () => void
  /** They were a note of its own, which is not there any more. */
  deletedElsewhere: () => void
  /** Written over the whole window, or no longer. */
  fills: (full: boolean) => void
}

/**
 * The notes a thing carries, held and saved with every other note: one save at a time, the last
 * words sent as the page goes, and a failure said until it is mended.
 */
export function useHeldNotes<T extends Written>(
  ...held: Parameters<typeof useNoteDraft<T>>
): HeldNotes {
  const drafts = useNoteDrafts()
  const [draft, state] = useNoteDraft<T>(...held)
  const { body } = state.text
  return {
    text: body,
    // Nothing written, and nothing to say of it.
    says: body === '' && !state.sending ? '' : savingWords(state),
    state,
    change: (next) => drafts.write(draft, { body: next }),
    retry: () => drafts.flush(draft, { again: true }),
    deletedElsewhere: () => drafts.deletedElsewhere(draft),
    fills: (full) => drafts.fills(draft, full),
  }
}
