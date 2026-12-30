import { dueLine } from '../../../platform/time/dates'
import { DUE_CHIP, dueTone } from '../../../platform/time/dueTone'

/** Since when someone is due a word, on Today and on their own page: "Due Oct 3". */
export const DueTag = ({ on, today }: { on: string; today: string }) => (
  <span
    className={`inline-flex h-5.5 shrink-0 items-center rounded-control px-2 text-meta font-medium whitespace-nowrap ${DUE_CHIP[dueTone(on, today)]}`}
  >
    {dueLine(on, today)}
  </span>
)
