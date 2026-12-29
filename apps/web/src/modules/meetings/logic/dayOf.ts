import type { MeetingOccurrence } from '@ctws/contracts'
import { ymd } from '../../../platform/time/dates'

/**
 * The day a meeting falls on for its reader, whose zone its hours are shown in: its own clock,
 * in the zone it was agreed in, may be a day ahead or behind.
 */
export const dayOf = (m: Pick<MeetingOccurrence, 'startsAt'>, zone: string) =>
  ymd(new Date(m.startsAt), zone)
