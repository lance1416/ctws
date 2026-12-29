import { idFrom, organisationId, type OrganisationResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { isUnread } from '../../../platform/http/gone'
import { organisationAtQuery } from '../api'

/**
 * For the address of an organisation that is not in the list: the one it was merged into, drawn
 * by `children`, or `otherwise`.
 */
export function Merged({
  id,
  otherwise,
  children,
}: {
  id: string
  otherwise: ReactNode
  children: (kept: OrganisationResponse) => ReactNode
}) {
  const asked = idFrom(organisationId, id)
  const kept = useQuery(organisationAtQuery(asked))
  if (isUnread(kept) || kept.data?.id === asked) return otherwise
  return kept.data ? children(kept.data) : null
}
