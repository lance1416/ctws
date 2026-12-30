import type { LostResponse } from '@ctws/contracts'

/** What a change to a series takes from the dates changed on their own; null where nothing. */
export function lostWords({
  moved,
  cancelled,
  isKept,
}: LostResponse & {
  /** Undo brings them back. */
  isKept: boolean
}): string | null {
  const parts = [
    moved === 1 && '1 moved date goes back to the series',
    moved > 1 && `${moved} moved dates go back to the series`,
    cancelled === 1 && '1 cancelled date is not kept',
    cancelled > 1 && `${cancelled} cancelled dates are not kept`,
  ].filter((p) => p !== false)
  if (parts.length === 0) return null
  return `${parts.join(', and ')}.${isKept ? '' : ' Undo does not bring them back.'}`
}
