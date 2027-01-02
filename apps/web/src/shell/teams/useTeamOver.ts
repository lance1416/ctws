import { api, type DeletedResponse, type Team } from '@ctws/contracts'
import { useQueryClient } from '@tanstack/react-query'
import { call } from '../../platform/http/api'
import { mayHaveLanded } from '../../platform/http/retry'
import { pathNow } from '../../platform/http/space'
import { pageTitle } from '../../platform/ui/focusAfter'
import { useUndo } from '../../platform/ui/undo'
import { meKey } from '../auth'
import { useSayDeleted } from '../deletions'
import { dropTeam, isNotAMember } from './api'

/** How long the page waits to hear what became of the team. */
const WAITS_MS = 3000

/** The delete of the team as its owner can take it back, or null: none, or it could not be read. */
async function deleteOf(team: Team): Promise<DeletedResponse | null> {
  const list = await call(
    api.deletions.list,
    { query: { type: 'team' } },
    { signal: AbortSignal.timeout(WAITS_MS) },
  ).catch(() => null)
  const found = list?.deletions.find((d) => d.objectId === team.id)
  return found ? { undo: { deletionId: found.id, until: found.until } } : null
}

/**
 * The end of a team, for its owner: what is open of it gives way to the list of teams, and the foot
 * says it, with Undo.
 */
export function useTeamOver(team: Team) {
  const qc = useQueryClient()
  const say = useUndo()
  const sayDeleted = useSayDeleted()

  const leave = (answer: DeletedResponse | null) => {
    const isOpen = pathNow().split('/').includes(team.id)
    if (answer) sayDeleted({ id: team.id, name: team.name, answers: [answer] })
    else say.note(`You are not in ${team.name} any more.`)
    dropTeam(qc, team.id)
    // The list is there in place of the page, and what was pressed is not.
    if (isOpen) setTimeout(() => pageTitle()?.focus())
  }

  return {
    leave,
    /**
     * Whether a write failed because the team is over, which is then told. Nobody takes an owner
     * out, so the team was deleted: in another window, or by a delete (`isDelete`) whose answer was
     * lost.
     */
    isOver: async (error: unknown, { isDelete = false } = {}): Promise<boolean> => {
      const isOut = isNotAMember(error)
      if (!isOut && !(isDelete && mayHaveLanded(error))) return false
      const answer = await deleteOf(team)
      if (!answer && !isOut) return false
      leave(answer)
      void qc.invalidateQueries({ queryKey: meKey })
      return true
    },
  }
}
