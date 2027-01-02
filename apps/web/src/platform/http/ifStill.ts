import { CHANGED_SINCE } from '@ctws/contracts'
import { ApiError } from './api'
import { space } from './space'

/**
 * What the write of an Undo says besides: how its own action left things, so that what somebody else
 * made of them since stays. Of a private page nothing, where there is nobody else.
 */
export const ifStill = <T extends object>(left: T): { ifStill?: T } =>
  space.team ? { ifStill: left } : {}

/** Who changed what an Undo would take back, and nothing was written; null for any other failure. */
export const changedSince = (error: unknown): { by: string | null } | null =>
  error instanceof ApiError && error.type === CHANGED_SINCE ? { by: error.by ?? null } : null

/** What says that the thing is not as it was: changed, gone, or in a place that refuses the write. */
export const isAsItIsNow = (error: unknown) =>
  error instanceof ApiError && [404, 409, 422].includes(error.status)

/**
 * A later write of an Undo whose first has gone through: in a team, what the others have made of its
 * thing meanwhile stays, and the Undo is done all the same.
 */
export async function unlessOthers(write: Promise<unknown>): Promise<void> {
  try {
    await write
  } catch (e) {
    if (!space.team || !isAsItIsNow(e)) throw e
  }
}
