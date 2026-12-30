import type { CommunicationResponse, NamedParty } from '@ctws/contracts'
import { isRelated } from './parties'

/**
 * Who wrote it: I did, for one sent; for one received, its From, or the first party where none has
 * a role; for one in person, whom it was with. Null when it does not say: someone in To or Cc did
 * not write it.
 */
export function senderOf(
  m: Pick<CommunicationResponse, 'channel' | 'direction' | 'parties'>,
): NamedParty | 'you' | null {
  if (m.direction === 'sent' && m.channel !== 'in_person') return 'you'
  return (
    m.parties.find((p) => p.role === 'from') ??
    m.parties.find((p) => p.role === null && !isRelated(p, m.parties)) ??
    null
  )
}
