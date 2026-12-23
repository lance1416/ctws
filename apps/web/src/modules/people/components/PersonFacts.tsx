import type { LinkCandidate } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { OneLine } from '../../../platform/ui/OneLine'
import { Avatar } from '../../../platform/ui/Avatar'
import { KIND_ICON } from '../../../platform/ui/icons'
import { peopleQuery } from '../api'

/** A person listed among things of every kind: their avatar, in the first column. */
export function PersonMark({ thing }: { thing: LinkCandidate }) {
  return thing.type === 'person' ? (
    <Avatar initials={thing.initials} photo={thing.avatarId} />
  ) : null
}

/** A mention of a person in a note: their photo at 16, from the list already read; else the icon. */
export function PersonMentionMark({ id, fallback }: { id: string; fallback: ReactNode }) {
  const person = useQuery(peopleQuery()).data?.find((p) => p.id === id)
  if (!person?.avatarId) return fallback
  return <Avatar initials={null} photo={person.avatarId} size={16} />
}

/**
 * Where a person works now: the organisation of their current role; nothing with no current role.
 * Email, phone and projects stay on their page.
 */
export function PersonFact({ thing }: { thing: LinkCandidate }) {
  if (thing.type !== 'person' || !thing.org) return null
  const Building = KIND_ICON.organisation
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <Building size={14} aria-hidden="true" className="shrink-0" />
      <OneLine>{thing.org}</OneLine>
    </span>
  )
}
