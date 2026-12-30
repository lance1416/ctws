import { CloseIcon } from '../../../platform/ui/icons'

/** The × at the end of one of a list being written. */
export function Remove({ what, onRemove }: { what: string; onRemove: () => void }) {
  return (
    <button
      type="button"
      onClick={onRemove}
      aria-label={`Remove ${what}`}
      className="inline-grid size-7 shrink-0 place-items-center rounded-control text-muted hover:bg-hover hover:text-ink max-lg:tap"
    >
      <CloseIcon size={14} aria-hidden="true" />
    </button>
  )
}
