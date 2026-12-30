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
): FormParty[] => {
  // The places last: one email has one From, and always a To, whoever came or went since.
  const placed = reRole(
    now.map((p) => {
      const old = were.find((o) => sameParty(o, p))
      return old ? { ...p, role: old.role } : p
    }),
    direction,
    channel,
  )
  // Where nobody was in From, nobody is made the sender.
  if (were.some((p) => p.role === 'from')) return placed
  return placed.map((p) => (p.role === 'from' ? { ...p, role: 'to' as const } : p))
}
