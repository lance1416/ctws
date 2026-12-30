import type { ObjectType } from '@ctws/contracts'
import { createContext, useContext, type ReactNode } from 'react'
import { LINK, UNDERLINE } from '../../platform/ui/buttonStyles'
import { LAYER } from '../../platform/ui/layers'
import { ThingName } from '../inspector'

/** Takes its own press above an entry's title, whose link is the whole entry on a phone. */
export const ABOVE_ENTRY = `relative ${LAYER.raised} max-lg:tap`

/** Of the things a timeline's changes name, those deleted since. */
export const DeletedSince = createContext<readonly string[]>([])

/**
 * A thing named within a timeline's words, opening it; its name alone when its id was not kept,
 * and in grey when it was deleted.
 */
export function ThingNamed({
  type,
  id,
  children,
}: {
  type: ObjectType
  id: string | null
  children: ReactNode
}) {
  const deleted = useContext(DeletedSince)
  if (!id) return <>{children}</>
  if (deleted.includes(id)) {
    return (
      <span title="Deleted" className="text-muted">
        {children}
      </span>
    )
  }
  return (
    <ThingName type={type} id={id} className={`${LINK} ${ABOVE_ENTRY}`}>
      {children}
    </ThingName>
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
    <ThingName
      type={type}
      id={id}
      at={at}
      className={`font-medium ${UNDERLINE} max-lg:after:absolute max-lg:after:inset-0`}
    >
      {children}
    </ThingName>
  )
}
