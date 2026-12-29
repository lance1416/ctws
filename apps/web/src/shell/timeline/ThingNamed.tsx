import type { ObjectType } from '@ctws/contracts'
import type { ReactNode } from 'react'
import { LINK } from '../../platform/ui/buttonStyles'
import { LAYER } from '../../platform/ui/layers'
import { OpensBeside } from '../inspector'
import { useRegistry } from '../registry'

/** Takes its own press above an entry's title, whose link is the whole entry on a phone. */
export const ABOVE_ENTRY = `relative ${LAYER.raised} max-lg:tap`

/** A thing named within a timeline's words, opening it; its name alone when its id was not kept. */
export function ThingNamed({
  type,
  id,
  children,
}: {
  type: ObjectType
  id: string | null
  children: ReactNode
}) {
  if (!id) return <>{children}</>
  return (
    <ThingLink type={type} id={id} className={`${LINK} ${ABOVE_ENTRY}`}>
      {children}
    </ThingLink>
  )
}

/** What an entry is about, opening it. On a phone the whole entry is the press. */
export function EntryTitle({
  type,
  id,
  at,
  children,
}: {
  type: ObjectType
  id: string
  /** Which occurrence, for a meeting. */
  at?: string
  children: ReactNode
}) {
  return (
    <ThingLink
      type={type}
      id={id}
      at={at}
      className="font-medium hover:underline max-lg:after:absolute max-lg:after:inset-0"
    >
      {children}
    </ThingLink>
  )
}

function ThingLink({
  type,
  id,
  at,
  className,
  children,
}: {
  type: ObjectType
  id: string
  at?: string | undefined
  className: string
  children: ReactNode
}) {
  const to = useRegistry().relationFor(type).to(id)
  return (
    <OpensBeside
      thing={at ? { type, id, at } : { type, id }}
      to={at ? `${to}?${new URLSearchParams({ at })}` : to}
      className={`max-w-full ${className}`}
    >
      {children}
    </OpensBeside>
  )
}
