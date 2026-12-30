import type { KeyTable } from '../../platform/keyboard/keyTable'
import type { Chord, Creator } from '../contract'
import { JUMP_PREFIX, NEW_PREFIX, PIN_LINK_KEY } from './chords'

export type AnywhereAction =
  | 'capture'
  | 'search'
  | 'help'
  | 'sidebar'
  | 'jump'
  | 'link'
  | 'remind'
  | 'new'
  | 'nextRow'
  | 'previousRow'

/**
 * The keys that work on every page. A jump is the prefix and then a chord's own key, so
 * each chord is a line of its own, and the prefix is the press that starts any of them.
 */
export function anywhereKeys(
  chords: readonly Chord[],
  creates: readonly Creator[] = [],
): KeyTable<AnywhereAction> {
  return {
    title: 'Anywhere',
    rows: [
      {
        keys: 'Ctrl+K',
        does: 'Search, or go to any page',
        presses: { 'Ctrl+k': 'search', 'Meta+k': 'search' },
      },
      {
        keys: 'J K',
        does: 'Go to the list, and along it',
        presses: { j: 'nextRow', k: 'previousRow', ArrowDown: 'nextRow', ArrowUp: 'previousRow' },
      },
      { keys: 'C', does: 'Capture', presses: { c: 'capture' } },
      { keys: 'L', does: 'Connect this to something', presses: { l: 'link' } },
      { keys: 'R', does: 'Remind me about this', presses: { r: 'remind' } },
      { keys: '?', does: 'This list', presses: { '?': 'help' } },
      { keys: '[', does: 'Hide or show the left column', presses: { '[': 'sidebar' } },
      {
        keys: 'Esc',
        does: 'Close the side panel or the window',
        presses: {},
      },
      // Only while focus is in the inspector, where the inspector itself answers it.
      { keys: 'Alt+←', does: 'Back, in the side panel', presses: {} },
      ...chords.map((c) => ({
        keys: `${JUMP_PREFIX.toUpperCase()} ${c.key.toUpperCase()}`,
        does: c.label,
        presses: { [JUMP_PREFIX]: 'jump' as const },
      })),
      ...creates.map((c) => ({
        keys: `${NEW_PREFIX.toUpperCase()} ${c.key.toUpperCase()}`,
        // The kind's name: the group already says New.
        does: c.label,
        presses: { [NEW_PREFIX]: 'new' as const },
      })),
      {
        keys: `${NEW_PREFIX.toUpperCase()} ${PIN_LINK_KEY.toUpperCase()}`,
        does: 'Web link',
        presses: { [NEW_PREFIX]: 'new' as const },
      },
    ],
  }
}
