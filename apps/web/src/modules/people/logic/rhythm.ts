import { TOUCH_EVERY, type TouchEvery } from '@ctws/contracts'
import { shortDay } from '../../../platform/time/dates'

/** How often to be in touch, as every list and row says it. */
export const EVERY: Record<TouchEvery, string> = {
  off: 'Off',
  '1w': 'Every week',
  '2w': 'Every 2 weeks',
  '1m': 'Every month',
  '3m': 'Every 3 months',
  '6m': 'Every 6 months',
  '1y': 'Every year',
}

/** One choice of a rhythm; null is what the circles say. */
export type RhythmChoice = { value: TouchEvery | null; label: string }

/**
 * What a person's rhythm can be, which it is, and what holds for them. In a circle with one of its own, following it comes first and Off
 * says it is off for the circles too; in none, Off is only Off, and leaves them free to follow a
 * circle later.
 */
export function rhythmChoices(
  own: TouchEvery | null,
  circles: TouchEvery | null,
): { value: TouchEvery | null; said: string; choices: RhythmChoice[] } {
  const value = own === 'off' && !circles ? null : own
  const choices: RhythmChoice[] = [
    ...(circles
      ? [
          { value: null, label: `From circles: ${EVERY[circles]}` },
          { value: 'off' as const, label: 'Off, even for circles' },
        ]
      : [{ value: null, label: EVERY.off }]),
    ...TOUCH_EVERY.filter((e) => e !== 'off').map((e) => ({ value: e, label: EVERY[e] })),
  ]
  const said =
    value === null ? EVERY[circles ?? 'off'] : choices.find((c) => c.value === value)!.label
  return { value, said, choices }
}

/** "Last in touch Sep 3", or that there has been nothing yet. */
export const lastWords = (last: string | null, today: string) =>
  last ? `Last in touch ${shortDay(last, today)}` : 'Not in touch yet'
