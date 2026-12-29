import type { ObjectType } from '@ctws/contracts'
import { thingAddress } from '@ctws/core'

/** The thing of this app whose page an address is; one of another host may be another app's. */
export function thingHere(url: string, origin: string): { type: ObjectType; id: string } | null {
  try {
    return new URL(url).origin === origin ? thingAddress(url) : null
  } catch {
    return null
  }
}
