import type { ComponentProps } from 'react'
import { SetWindow } from '../ui/SetWindow'
import type { InBox } from './ValueBox'

/** A window over the page, under the value it changes, which reads as it did. */
export function ValueWindow({
  box: { label, describedBy, reads },
  ...window
}: { box: InBox } & Omit<ComponentProps<typeof SetWindow>, 'trigger'>) {
  return (
    <span className="relative flex min-h-8 min-w-0 flex-1 items-center px-2.5 py-1 text-ui text-ink max-lg:min-h-11">
      {reads}
      <SetWindow
        {...window}
        trigger={
          <button
            type="button"
            aria-label={label}
            aria-describedby={describedBy}
            className="absolute inset-0"
          />
        }
      />
    </span>
  )
}
