import type { ObjectType } from '@ctws/contracts'
import { thingAddress } from '@ctws/core'
import { pathIn, space, spaceOf } from '../../platform/http/space'

/**
 * The thing of this page's workspace whose page an address is; one of another host may be another
 * app's, and one of another workspace is not to be connected from here.
 */
export function thingHere(url: string, origin: string): { type: ObjectType; id: string } | null {
  try {
    const at = new URL(url)
    if (at.origin !== origin || spaceOf(at.pathname).team !== space.team) return null
    at.pathname = pathIn(at.pathname)
    return thingAddress(at.href)
  } catch {
    return null
  }
}
