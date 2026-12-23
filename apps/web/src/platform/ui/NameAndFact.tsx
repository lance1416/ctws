import type { ReactNode } from 'react'
import { OneLine } from './OneLine'

/**
 * A row's name with what is said of it at the end. Where both do not fit, the name has two thirds
 * of the line and the fact one; what either does not need, the other has. A fact that cuts itself
 * short (`truncate`) gives way; a day or a chip stays whole.
 */
export function NameAndFact({
  name,
  fact,
  className = '',
}: {
  name: ReactNode
  fact?: ReactNode
  className?: string
}) {
  return (
    <span className={`flex min-w-0 items-center justify-between gap-x-3 ${className}`}>
      <span className="flex max-w-max min-w-0 grow-2 basis-0 flex-col">{name}</span>
      {/* What is in it is the line's own item, so its own width decides whether it gives way. */}
      <span className="contents text-meta text-muted whitespace-nowrap *:max-w-max *:grow *:basis-0">
        {typeof fact === 'string' ? <OneLine>{fact}</OneLine> : fact}
      </span>
    </span>
  )
}
