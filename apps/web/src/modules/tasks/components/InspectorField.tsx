import type { ReactNode } from 'react'

/** The inspector's field rows: an icon, a name, then the value, in one grid. */
export const FIELDS = 'grid grid-cols-[16px_104px_minmax(0,1fr)] items-center gap-x-2.5'

/** In a field, the way to add to it. */
export const FIELD_ADD =
  '-mx-1.5 h-8 self-start rounded-control px-1.5 text-ui text-muted hover:bg-hover hover:text-ink max-lg:h-11 max-lg:min-w-11 max-lg:text-left'

/**
 * One field, a line of its own, read or edited in place. `top` holds the icon and name to the
 * first line of a value that runs to several (a list, a row of choices).
 */
export function Field({
  icon,
  name,
  top = false,
  children,
}: {
  icon: ReactNode
  name: string
  top?: boolean
  children: ReactNode
}) {
  const align = top ? 'self-start pt-2 max-lg:pt-3.5' : ''
  return (
    <>
      <span aria-hidden="true" className={`flex text-muted ${align}`}>
        {icon}
      </span>
      <dt className={`text-ui text-muted ${top ? 'self-start pt-1.5 max-lg:pt-3' : ''}`}>{name}</dt>
      <dd className="flex min-h-8 min-w-0 items-center max-lg:min-h-11">{children}</dd>
    </>
  )
}
