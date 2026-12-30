import { useContext, type ComponentType, type ReactNode } from 'react'
import { ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { CloseIcon } from '../../platform/ui/icons'
import { InSheet } from '../../platform/ui/phone'
import { useCloseInspector } from './close'
import { InspectorContext, useNarrowName } from './narrow'

/**
 * A full list's head in the inspector, the block's own with close beside it. Its name is the way
 * back from a row opened in its place.
 */
export function ListHead({
  badge,
  title,
  count,
  action,
}: {
  badge: { icon: ComponentType<{ size?: number; className?: string }>; tint: string }
  title: string
  /** Left out while it is not known. */
  count?: number | undefined
  action?: ReactNode
}) {
  useNarrowName(title)
  const close = useCloseInspector()
  const inspector = useContext(InspectorContext)
  // On a phone the sheet's bar closes it, but where the bar leads back instead.
  const barCloses = useContext(InSheet) && !inspector?.hasBack
  const Icon = badge.icon
  return (
    <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line pr-2 pl-3">
      <span
        aria-hidden="true"
        className={`inline-grid size-6 shrink-0 place-items-center rounded-control ${badge.tint}`}
      >
        <Icon size={14} />
      </span>
      <h2
        tabIndex={-1}
        className="min-w-0 truncate text-ui font-medium text-ink focus:outline-none"
      >
        {title}
      </h2>
      {count !== undefined && <span className="text-meta text-muted tabular-nums">{count}</span>}
      <span aria-hidden="true" className="flex-1" />
      {action}
      {!barCloses && (
        <button
          type="button"
          onClick={close}
          aria-label="Close"
          title="Close  Esc"
          className={ICON_BUTTON}
        >
          <CloseIcon size={16} aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
