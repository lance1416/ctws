import { space } from '../../platform/http/space'
import type { KeyTable } from '../../platform/keyboard/keyTable'

const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const
type Digit = (typeof DIGITS)[number]
type OpenDigit = `open${Digit}`
type ProjectAction = 'switchView' | OpenDigit

/** Each digit key, to the action that opens what is numbered with it. */
const digitPresses = Object.fromEntries(DIGITS.map((d) => [d, `open${d}` as const])) as Record<
  Digit,
  OpenDigit
>

/** A handler for each digit, from what opens the web link pinned at a digit. */
export const digitHandlers = (open: (digit: number) => void) =>
  Object.fromEntries(DIGITS.map((d) => [`open${d}` as const, () => open(Number(d))]))

/** On a project's page. */
export const PROJECT_KEYS: KeyTable<ProjectAction> = {
  title: 'On a project',
  rows: [
    {
      keys: '1–9',
      does: 'Open a pinned link',
      presses: digitPresses,
    },
    { keys: 'B', does: 'Switch between tree and board', presses: { b: 'switchView' } },
  ],
}

/**
 * The pinned links' cells: two rows of four, the last cell pinning another. A team's also hold what
 * is for everybody in it, so there every digit opens one.
 */
export const PINNED_LINKS_SHOWN = space.team ? 9 : 7

/** On the workbench: the pinned links, by the digit on each. */
export const WORKBENCH_KEYS: KeyTable<OpenDigit> = {
  title: 'On the Workbench',
  rows: [
    {
      keys: `1–${PINNED_LINKS_SHOWN}`,
      does: 'Open a pinned link',
      presses: Object.fromEntries(
        DIGITS.slice(0, PINNED_LINKS_SHOWN).map((d) => [d, digitPresses[d]]),
      ) as Partial<Record<Digit, OpenDigit>>,
    },
  ],
}
