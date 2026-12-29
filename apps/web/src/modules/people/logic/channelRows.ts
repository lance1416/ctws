import type { PersonChannel } from '@ctws/contracts'

/**
 * One way to reach someone, as a form holds it. `touched`: left at least once, so a row still
 * being typed is not scolded. `seed`: the country code the form put there itself; a row holding
 * only that is still empty. `saved`: as stored, untouched this time. `raw`: not yet seen by the
 * phone module, which loads late.
 */
export type ChannelRow = PersonChannel & {
  touched?: boolean
  seed?: string
  saved?: boolean
  raw?: true
}
