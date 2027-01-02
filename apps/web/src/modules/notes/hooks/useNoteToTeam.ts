import type { WorkspaceId } from '@ctws/contracts'
import { refusalText } from '../../../platform/http/retry'
import type { NoteText } from '../../../platform/notes/noteDrafts'
import { handDraft } from '../../../platform/ui/drafts'
import { useUndo } from '../../../platform/ui/undo'
import { useAskMembers, useGoToSpace } from '../../../shell/teams'
import { NOTES_ID } from '../logic/id'

/** What a new note's page begins with, handed to it by that of another workspace. */
export const HANDED = 'note:new'

/** The words of a note that is not made yet: taken out of it, not to be saved, and put back. */
export type Words = { letGo: () => NoteText; putBack: (words: NoteText) => void }

/**
 * A new note is saved as it is written, so one meant for a team is written on that team's page:
 * opens it there with the words there are, which are not saved here first. If the page stays after
 * all, the words are back on it.
 */
export function useNoteToTeam(): (team: WorkspaceId, words: Words) => Promise<void> {
  const say = useUndo()
  const goTo = useGoToSpace()
  const askMembers = useAskMembers()
  return async (team, { letGo, putBack }) => {
    let held = letGo()
    let isGone = false
    /** All the words, with those written meanwhile. */
    const take = () => {
      const more = letGo()
      held = {
        title: more.title || held.title,
        body: [held.body, more.body].filter(Boolean).join('\n'),
      }
      return held
    }
    try {
      // Taken out of the team since, they would find neither the page nor the words.
      await askMembers(team)
      if (!handDraft(team, HANDED, take())) throw new Error('storage')
      await goTo(team, `/${NOTES_ID}/new`, () => {
        isGone = true
        handDraft(team, HANDED, take())
      })
    } catch (error) {
      say.note(refusalText(error) ?? 'Couldn’t open the team. Try again.')
    }
    if (isGone) return
    // Left there, they would be saved in the team by the next new note of this tab.
    handDraft(team, HANDED, null)
    const words = take()
    held = { title: '', body: '' }
    putBack(words)
  }
}
