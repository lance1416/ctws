import type { Channel, Direction } from '@ctws/contracts'
import { reRole, sameParty, type FormParty } from './parties'

/**
 * Those on a message now, as a change is taken back: each who was on it before it in the place they
 * had then, and one added since where the message can hold them.
 */
export const asTheyStood = (
  now: FormParty[],
  were: readonly FormParty[],
  direction: Direction,
  channel: Channel,
): FormParty[] =>
  reRole(now, direction, channel).map((p) => {
    const old = were.find((o) => sameParty(o, p))
    return old ? { ...p, role: old.role } : p
  })
