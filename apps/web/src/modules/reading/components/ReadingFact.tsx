import type { LinkCandidate } from '@ctws/contracts'
import { OneLine } from '../../../platform/ui/OneLine'

/** A reading item listed among things of every kind: its author, or nothing. */
export function ReadingFact({ thing }: { thing: LinkCandidate }) {
  return thing.type === 'reading' && thing.author ? <OneLine>{thing.author}</OneLine> : null
}
