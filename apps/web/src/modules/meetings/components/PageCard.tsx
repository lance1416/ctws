import { type ReactNode, useId } from 'react'
import { useIsInPanel } from '../../../shell/inspector'

/** The page's card, its head as the connections'. In the inspector a part of the one column. */
export function PageCard({
  title,
  count,
  actions,
  children,
}: {
  title: string
  count?: number
  /** At the end of its head; under the name where there is no room for it. */
  actions?: ReactNode
  children: ReactNode
}) {
  const head = useId()
  const panel = useIsInPanel()
  return (
    <section
      aria-labelledby={head}
      className={`min-w-0 [--edge:1rem] ${panel ? 'border-t border-line' : 'overflow-hidden rounded-container border border-line bg-panel'}`}
    >
      <div
        className={`flex min-h-11 items-center gap-2 border-b border-line px-4 max-lg:flex-wrap max-lg:py-1.5 ${panel ? 'flex-wrap py-1.5' : ''}`}
      >
        <h2 id={head} tabIndex={-1} className="text-head text-ink focus:outline-none">
          {title}
        </h2>
        {count !== undefined && (
          <span data-count className="text-meta text-muted tabular-nums">
            {count}
          </span>
        )}
        {actions && <div className={panel ? 'w-full' : 'ml-auto max-lg:w-full'}>{actions}</div>}
      </div>
      {children}
    </section>
  )
}
