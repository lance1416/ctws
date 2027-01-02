import {
  type DeletedKind,
  type DeletionId,
  type Deletion,
  OBJECT_TYPES,
  type RestoredResponse,
} from '@ctws/contracts'
import { useMutation } from '@tanstack/react-query'
import { useNavigate } from 'react-router-dom'
import { refusalText } from '../../platform/http/retry'
import { useUndo } from '../../platform/ui/undo'
import { useAccountToday } from '../auth'
import { useRegistry } from '../registry'
import { webLinkKeys } from '../webLinks/api'
import { deletionKeys, restore } from './api'
import { focusOnceThere, onNextPlace } from './place'
import { couldNotRestore, refusedWords, restoredWords } from './words'

/** Where a thing is opened once it is back. */
type Place = Pick<RestoredResponse, 'type' | 'objectId' | 'in' | 'meeting'>

/** A page has one place for its web links, and a phone's may draw another out of sight. */
const webLinksHead = () =>
  [...document.querySelectorAll<HTMLElement>('main section[aria-label="Web links"] h2')].find(
    (h) => h.offsetParent !== null,
  ) ?? null

function useOpenBack() {
  const registry = useRegistry()
  const navigate = useNavigate()
  const to = (type: DeletedKind, id: string): string => {
    if (type === 'folder') return `/notes?folder=${id}`
    // What a web link was on is known, or it could not come back; no team is deleted yet.
    return type === 'resource' || type === 'team' ? '/' : registry.relationFor(type).to(id)
  }
  return ({ type, objectId, in: held, meeting }: Place) => {
    if (type === 'resource' && held) {
      onNextPlace(() => focusOnceThere(webLinksHead))
      return void navigate(to(held.type, held.id))
    }
    // The end of a series: the first date that is back.
    const at = meeting?.span === 'end' ? `?${new URLSearchParams({ at: meeting.from })}` : ''
    void navigate(`${to(type, objectId)}${at}`)
  }
}

type Restore = {
  id: DeletionId
  name: string
  /** What the thing was on, to be restored before it. */
  owner?: string | null
  onBack: (back: RestoredResponse) => void
  /** Not back: refused, or failed with a way to try again. */
  onFailed?: () => void
  /** Said when it is gone for ever, in place of the list's words. */
  gone?: string
}

/**
 * Brings one deleted thing back, from the list, from its own page or by Undo. Anything may have
 * gone with it, so every list is read again. Why it is not back is said at the foot.
 */
export function useRestore() {
  const say = useUndo()
  const write = useMutation({
    mutationFn: (id: DeletionId) => restore(id),
    meta: {
      changes: OBJECT_TYPES,
      awaits: [deletionKeys.all, webLinkKeys.all],
      ownsError: true,
    },
  })
  return async function run(asked: Restore): Promise<void> {
    const { id, name, owner = null, onBack, onFailed, gone } = asked
    let back: RestoredResponse
    try {
      back = await write.mutateAsync(id)
    } catch (e) {
      const why = refusedWords(e, name, owner, gone) ?? refusalText(e)
      say.failed(() => void run(asked), why, couldNotRestore(name))
      onFailed?.()
      return
    }
    onBack(back)
  }
}

/** Says that a thing is back, and where, with the way to it. */
export function useSayBack() {
  const say = useUndo()
  const open = useOpenBack()
  const today = useAccountToday()
  return (back: RestoredResponse) =>
    say.tell(restoredWords(back, today).said, { label: 'Open', onPress: () => open(back) })
}

/** The same for one that another window brought back: only what it was is known. */
export function useSayBackAlready() {
  const say = useUndo()
  const open = useOpenBack()
  return (d: Deletion) => say.tell(`Restored ${d.title}`, { label: 'Open', onPress: () => open(d) })
}
