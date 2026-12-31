import { StorageUnreachable } from '../../platform/storage'

/** Something the person at the terminal can act on: its message is all they are shown. */
export class DumpError extends Error {}

/** The store does not say which of these it is. */
export const NO_STORAGE =
  'The file storage isn’t answering, or it refuses this server’s key or bucket. See that it runs, ' +
  'and that the S3_ lines in .env are right.'

/** Without what could drive a terminal: a dump chooses some of these words. Line breaks stay. */
export const withoutControls = (text: string) => text.replace(/(?!\n)[\p{Cc}\p{Cf}]/gu, '')

export function messageOf(error: unknown): string {
  if (error instanceof StorageUnreachable) return NO_STORAGE
  return withoutControls(error instanceof Error ? error.message : String(error))
}
