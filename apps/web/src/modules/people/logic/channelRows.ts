import type { PersonChannel } from '@ctws/contracts'

/**
 * One way to reach someone, as a form holds it. `touched`: left at least once, so a row still
 * being typed is not scolded. `country`: a phone's, its value then being the number as that country
 * writes it; without one the row is as stored, not yet seen by the phone module, which loads late.
 */
export type ChannelRow = PersonChannel & {
  touched?: boolean
  country?: string
}
