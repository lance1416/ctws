import type { ReactNode } from 'react'
import { PhoneBackTo } from './PhoneBackTo'

/**
 * A phone page's title bar. Not drawn from 1024 up, where the top bar and the page's own head say
 * the same.
 */
export function PhoneHead({
  title,
  total,
  back,
  actions,
  children,
}: {
  title: ReactNode
  /** How many there are of what the page lists, beside its name. */
  total?: ReactNode
  back?: { to: string; label: string }
  actions?: ReactNode
  children?: ReactNode
}) {
  return (
    <header className="flex flex-col gap-1 pb-1 lg:hidden">
      {back && <PhoneBackTo {...back} />}
      <div className="flex min-h-11 items-center gap-1">
        <div className="flex min-w-0 flex-1 items-baseline gap-2.5">
          <h1 tabIndex={-1} className="min-w-0 truncate text-title text-ink focus:outline-none">
            {title}
          </h1>
          {total}
        </div>
        {actions}
      </div>
      {children}
    </header>
  )
}
