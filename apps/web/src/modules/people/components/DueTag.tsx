import { dueLine } from '../../../platform/time/dates'

/** Since when someone is due a word, on Today and on their own page: "Due Oct 3". */
export const DueTag = ({ on, today }: { on: string; today: string }) => (
  <span className="inline-flex h-5.5 shrink-0 items-center rounded-control bg-warn-bg px-2 text-meta font-medium whitespace-nowrap text-warn-t">
    {dueLine(on, today)}
  </span>
)
