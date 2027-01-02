import type { Who } from '@ctws/contracts'
import { ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { CloseIcon } from '../../platform/ui/icons'
import { MemberPicker } from '../teams/MemberPicker'

/** Whose a captured task is to be, as its days are beside it: dashed while it is nobody's. */
export function PersonChip({
  value,
  onPick,
  phone,
}: {
  value: Who | null
  onPick: (person: Who | null) => void
  phone: boolean
}) {
  return (
    <span
      data-person-chip
      className={`inline-flex max-w-full min-w-0 items-center rounded-control border ${
        value
          ? 'border-line-strong text-ink'
          : 'border-dashed border-line-strong text-muted hover:text-ink'
      }`}
    >
      <MemberPicker look="chip" value={value} onPick={onPick} />
      {value && (
        <button
          type="button"
          aria-label="Remove the person"
          onClick={() => onPick(null)}
          className={`${ICON_BUTTON} shrink-0 ${phone ? 'h-11 w-8' : 'size-6'} text-current`}
        >
          <CloseIcon size={12} aria-hidden="true" />
        </button>
      )}
    </span>
  )
}
