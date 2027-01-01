import type { DeletedResponse, DeletionId } from '@ctws/contracts'
import { useNavigate } from 'react-router-dom'
import { pathNow } from '../../platform/http/space'
import { useUndo } from '../../platform/ui/undo'
import { useAccountToday } from '../auth'
import { focusOnceThere, onNextPlace, placeNow } from './place'
import { useRestore, useSayBack } from './useRestore'
import { restoredWords } from './words'

/**
 * Says that a thing was deleted, and offers Undo where the server can bring it back. Called before
 * the page of the thing is left, so that Undo opens it again.
 */
export function useSayDeleted() {
  const say = useUndo()
  const sayBack = useSayBack()
  const restore = useRestore()
  const navigate = useNavigate()
  const today = useAccountToday()
  return ({
    id,
    name,
    said = `Deleted ${name}`,
    answers,
  }: {
    id: string
    name: string
    said?: string
    /** One for each delete it took: several series that end are taken back as one. */
    answers: readonly DeletedResponse[]
  }) => {
    const undos = answers.flatMap(({ undo }) => undo ?? [])
    if (undos.length === 0) return say.note(said)
    const from = placeNow()
    const wasOpen = from.pathname.split('/').includes(id)
    let landed = from
    if (wasOpen) onNextPlace((at) => (landed = at))

    const takeBack = async (n: number): Promise<void> => {
      const undo = undos[n]
      if (!undo) return
      await restore({
        id: undo.deletionId,
        name,
        gone: 'That can no longer be undone.',
        onBack: (back) => {
          if (n + 1 < undos.length) return void takeBack(n + 1)
          const at = placeNow()
          const { said: words, asItWas } = restoredWords(back, today)
          // Gone elsewhere since, the person stays there.
          if (at.pathname !== landed.pathname) return sayBack(back)
          if (!wasOpen) {
            if (!asItWas) sayBack(back)
            return
          }
          // Asked at once, its page may still be on its way out: it is called back all the same.
          if (at.to === from.to) focusOnceThere(undefined, { stayed: true })
          else onNextPlace(() => focusOnceThere())
          const { search, hash } = window.location
          void navigate(from.to, { replace: `${pathNow()}${search}${hash}` === from.to })
          if (!asItWas) say.note(words)
        },
      })
    }
    say.offer({ said, undo: () => takeBack(0) })
  }
}

/** Restore on the page of the deleted thing: the page shows the thing again, and says so. */
export function useRestoreHere() {
  const say = useUndo()
  const restore = useRestore()
  const today = useAccountToday()
  return (asked: { id: DeletionId; name: string; onFailed: () => void }) =>
    restore({
      ...asked,
      onBack: (back) => {
        say.note(restoredWords(back, today).said)
        focusOnceThere()
      },
    })
}
