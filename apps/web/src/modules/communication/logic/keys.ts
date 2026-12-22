import type { KeyTable } from '../../../platform/keyboard/keyTable'

/** The keys of a thread's page. */
export const THREAD_KEYS: KeyTable<'reply'> = {
  title: 'On a thread',
  rows: [{ keys: 'R', does: 'Reply to the latest message', presses: { r: 'reply' } }],
}
