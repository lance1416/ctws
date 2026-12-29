import { UNDERLINE } from '../../platform/ui/buttonStyles'
import type { ObjectType } from '@ctws/contracts'
import type { ReactNode } from 'react'
import { useRegistry } from '../registry'
import { OpensBeside } from './narrow'

/**
 * The name of a thing wherever it is said: a link to its page, opening it beside the page where its
 * kind can be. `className` is only how it looks.
 */
export function ThingName({
  type,
  id,
  at,
  title,
  className = `${UNDERLINE} max-lg:tap`,
  children,
}: {
  type: ObjectType
  id: string
  /** Which occurrence, for a meeting. */
  at?: string | undefined
  /** The whole name, where it may be cut. */
  title?: string | undefined
  className?: string
  children: ReactNode
}) {
  const to = useRegistry().relationFor(type).to(id)
  return (
    <OpensBeside
      thing={at ? { type, id, at } : { type, id }}
      to={at ? `${to}?${new URLSearchParams({ at })}` : to}
      title={title}
      className={`max-w-full min-w-0 ${className}`}
    >
      {children}
    </OpensBeside>
  )
}
