import type { ReactNode } from 'react'

/** The inspector's field rows: an icon, a name, then the value, in one grid. */
export const FIELDS = 'grid grid-cols-[16px_104px_minmax(0,1fr)] items-center gap-x-2.5'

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
