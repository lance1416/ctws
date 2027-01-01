import type { ObjectType } from '@ctws/contracts'
import { addressIn, space } from '../../platform/http/space'
import { copyText } from '../../platform/ui/copyText'
import { useUndo } from '../../platform/ui/undo'
import { useRegistry } from '../registry'

/** Copies the address of a thing's page, and says so; `to` where it is not its kind's own. */
export function useCopyLink() {
  const registry = useRegistry()
  const say = useUndo()
  return async ({ type, id }: { type: ObjectType; id: string }, to?: string) => {
    const path = to ?? registry.relationFor(type).to(id)
    const copied = await copyText(new URL(addressIn(space.team, path), window.location.origin).href)
    say.note(copied ? 'Link copied' : 'Couldn’t copy the link')
  }
}
