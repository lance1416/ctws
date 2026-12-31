import type { FileId, WorkspaceId } from '@ctws/contracts'

/** What the store holds, by the folder it is kept in. Every one of them is a WebP. */
const FOLDERS = ['avatars', 'previews'] as const

/** Where a file goes in the store. The id is new each time, so a key is never written twice. */
export const fileKey = (
  folder: (typeof FOLDERS)[number],
  workspaceId: WorkspaceId,
  id: FileId,
): string => `${folder}/${workspaceId}/${id}.webp`

const ID = '[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}'
const KEY = new RegExp(`^(${FOLDERS.join('|')})/${ID}/${ID}\\.webp$`)

/** Whether `key` is one `fileKey` makes. */
export const isFileKey = (key: string): boolean => KEY.test(key)
