import { addDays } from '@ctws/core/day'

/** How near a day something is due by is: passed, today or tomorrow, or after that or over. */
export type DueTone = 'late' | 'soon' | 'quiet'

/**
 * The one rule for the colour of a due day, on every page: late is red, today and tomorrow amber,
 * later grey. What is `over` (done, archived) asks for nothing, so its day is grey. `today` is
 * given; nothing here reads the clock.
 */
export function dueTone(day: string, today: string, over = false): DueTone {
  if (over) return 'quiet'
  if (day < today) return 'late'
  return day <= addDays(today, 1) ? 'soon' : 'quiet'
}

/** A due day as a chip. */
export const DUE_CHIP: Record<DueTone, string> = {
  late: 'bg-stop-bg text-stop-t',
  soon: 'bg-warn-bg text-warn-t',
  quiet: 'bg-hover text-muted',
}

/**
 * A due day as a value that a press changes: grey there says that nothing is written, so a day
 * further off is in ink, as the values beside it.
 */
export const DUE_VALUE: Record<DueTone, string> = {
  late: 'text-stop-t',
  soon: 'text-warn-t',
  quiet: 'text-ink',
}

/** A due day as words with no ground of their own. */
export const DUE_TEXT: Record<DueTone, string> = {
  late: 'text-stop-t',
  soon: 'text-warn-t',
  quiet: 'text-muted',
}

/** A due day as a sign, drawn. */
export const DUE_MARK: Record<DueTone, string> = {
  late: 'fill-stop',
  soon: 'fill-warn',
  quiet: 'fill-muted',
}
