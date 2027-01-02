import { api, type DeletedKind, type DeletionId, type UserId } from '@ctws/contracts'
import { call } from '../../platform/http/api'
import { listPages } from '../lists'

export const deletionKeys = { all: ['deletions'] as const }

/** What was deleted lately and can still come back, the newest first. */
export const deletionPagesQuery = (asked: { q?: string; type?: DeletedKind; by?: UserId }) =>
  listPages([...deletionKeys.all, asked], (cursor, signal) =>
    call(api.deletions.list, { query: { ...asked, ...cursor } }, { signal }),
  )

export const restore = (id: DeletionId) => call(api.deletions.restore, { params: { id } })

export const deleteForEver = (id: DeletionId) => call(api.deletions.remove, { params: { id } })

/** Empties the list as it was seen: up to its newest, and no more than there were. */
export const emptyDeletions = (seen: { upTo: string; count: number }) =>
  call(api.deletions.empty, { query: seen })
