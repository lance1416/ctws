/** What a message came or went by. */
export const CHANNELS = ['email', 'call', 'message', 'in_person', 'other'] as const
export type Channel = (typeof CHANNELS)[number]
