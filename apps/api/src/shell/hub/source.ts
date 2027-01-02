import type { ReadyTaskResponse, TodayTaskResponse, UserId } from '@ctws/contracts'
import type { Queryable } from '../../platform/db/client'
import type { Actor } from '../../platform/db/scope'

/** The person whose day it is, in one of their workspaces. */
export type Mine = Actor & { by: UserId }

/**
 * What the modules know of a person's day. Each reads the one workspace it is given: of a private
 * one all, of a team only what is the person's.
 */
export type HubSource = {
  today: (q: Queryable, at: Mine) => Promise<TodayTaskResponse[]>
  /** With when the person was given each that is new to them. */
  ready: (q: Queryable, at: Mine) => Promise<(ReadyTaskResponse & { newSince: string | null })[]>
}
