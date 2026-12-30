import type { CommunicationResponse, NamedParty } from '@ctws/contracts'
import { isRelated } from './parties'

/**
 * Who wrote it: I did, for one sent; for one received, its From, or the first party where none has
 * a role. Null when it does not say: someone in To or Cc did not write it.
 */
export function senderOf(
  m: Pick<CommunicationResponse, 'direction' | 'parties'>,
): NamedParty | 'you' | null {
  if (m.direction === 'sent') return 'you'
  return (
    m.parties.find((p) => p.role === 'from') ??
    m.parties.find((p) => p.role === null && !isRelated(p, m.parties)) ??
    null
  )
}
