import type { CommunicationResponse, NamedParty } from '@ctws/contracts'

/** An organisation that came along with a person: not one the message was to or from. */
const related = (p: NamedParty, all: readonly NamedParty[]) =>
  p.type === 'organisation' && p.role === null && all.some((o) => o.type === 'person')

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
    m.parties.find((p) => p.role === null && !related(p, m.parties)) ??
    null
  )
}
