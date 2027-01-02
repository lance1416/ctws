import type { Team } from '@ctws/contracts'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { refusalText } from '../../platform/http/retry'
import { Block } from '../../platform/ui/Block'
import { Button } from '../../platform/ui/Button'
import { DeleteConfirm } from '../../platform/ui/DeleteConfirm'
import { pageTitle } from '../../platform/ui/focusAfter'
import { DeleteIcon } from '../../platform/ui/icons'
import { useUndo } from '../../platform/ui/undo'
import { useSayDeleted } from '../deletions'
import { deleteTeam, dropTeam, teamKeys, useMembers } from './api'
import { deleteQuestion } from './words'

/** Deletes the team for everyone in it, once its name is typed. */
export function DeleteTeam({ team }: { team: Team }) {
  const qc = useQueryClient()
  const members = useMembers(team.id)
  const say = useUndo()
  const sayDeleted = useSayDeleted()
  const [asking, setAsking] = useState(false)
  const drop = useMutation({
    mutationFn: () => deleteTeam(team.id, team.name),
    meta: { changes: [], gone: [teamKeys.of(team.id)], ownsError: true },
    onSuccess: (answer) => {
      setAsking(false)
      sayDeleted({ id: team.id, name: team.name, answers: [answer] })
      dropTeam(qc, team.id)
      // The list is there in place of this page, and the button that asked is not.
      setTimeout(() => pageTitle()?.focus())
    },
    onError: (e) => {
      setAsking(false)
      say.failed(() => drop.mutate(), refusalText(e), `Couldn’t delete ${team.name}.`)
    },
  })
  return (
    <Block
      badge={{ icon: DeleteIcon, tint: 'text-muted' }}
      title="Delete the team"
      className="max-lg:rounded-phone"
    >
      <div className="flex min-h-11 items-center gap-3 py-1.5 pr-1.5 pl-3">
        <p className="min-w-0 flex-1 text-ui text-ink max-lg:text-row">
          All its projects, notes and meetings go, for everyone.
        </p>
        <Button look="destructive" onClick={() => setAsking(true)} className="shrink-0">
          Delete team…
        </Button>
      </div>
      {asking && (
        <DeleteConfirm
          label={`Delete ${team.name}`}
          message={deleteQuestion(team.name, members.data?.length)}
          typed={{ label: 'Type the name of the team', is: team.name }}
          busy={members.isPending || drop.isPending}
          onConfirm={() => drop.mutate()}
          onCancel={() => setAsking(false)}
        />
      )}
    </Block>
  )
}
