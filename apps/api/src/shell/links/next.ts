import {
  IN_TOUCH_DAYS,
  QUIET_AFTER_DAYS,
  type NextAbout,
  type ObjectType,
  type ProjectStanding,
  type WorkspaceId,
} from '@ctws/contracts'
import { addDays } from '@ctws/core'
import type { Queryable } from '../../platform/db/client'
import { localOf } from '../../platform/zone'
import type { Exchange, NextAt, Whom } from './linkable'
import type { LinkRegistry } from './registry'

/**
 * What comes next about each of these things, by their id: every module with things still
 * to come adds its part, a meeting from one, a follow-up from another. Things with nothing next are
 * left out.
 */
export async function nextAbout(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  about: readonly { type: ObjectType; id: string }[],
  at: NextAt,
): Promise<Map<string, NextAbout>> {
  const out = new Map<string, NextAbout>()
  if (about.length === 0) return out
  const parts = await Promise.all(registry.all.map((l) => l.nextAbout?.(q, workspaceId, about, at)))
  for (const part of parts) {
    for (const [id, next] of part ?? []) out.set(id, { ...out.get(id), ...next })
  }
  return out
}

/**
 * The latest exchange with each of these people or organisations, by their id, across every module
 * that keeps exchanges: whichever of a message and a meeting that took place was last. None, not a
 * key.
 */
export async function lastAbout(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  about: readonly string[],
  now: Date,
  whom: Whom = { type: 'person' },
): Promise<Map<string, Exchange>> {
  const out = new Map<string, Exchange>()
  if (about.length === 0) return out
  const parts = await Promise.all(
    registry.all.map((l) => l.lastAbout?.(q, workspaceId, about, now, whom)),
  )
  for (const part of parts) {
    for (const [id, last] of part ?? []) {
      const held = out.get(id)
      if (!held || held.at < last.at) out.set(id, last)
    }
  }
  return out
}

/** Which side of "lately" and "a while" an exchange at `at` falls, by the account's days. */
export function touchSides(now: Date, timezone: string) {
  const today = localOf(now, timezone).slice(0, 10)
  const dayOf = (at: string) => localOf(new Date(at), timezone).slice(0, 10)
  return {
    recent: (at: string) => dayOf(at) >= addDays(today, -IN_TOUCH_DAYS),
    quiet: (at: string) => dayOf(at) <= addDays(today, -QUIET_AFTER_DAYS),
  }
}

/**
 * Where each of these things stands in projects, by their id: a project each, and
 * the stage of the node there related to it. None, not a key.
 */
export async function standingOf(
  registry: LinkRegistry,
  q: Queryable,
  workspaceId: WorkspaceId,
  about: readonly string[],
): Promise<Map<string, ProjectStanding[]>> {
  const out = new Map<string, ProjectStanding[]>()
  if (about.length === 0) return out
  const parts = await Promise.all(registry.all.map((l) => l.standingOf?.(q, workspaceId, about)))
  for (const part of parts) {
    for (const [id, standing] of part ?? []) out.set(id, [...(out.get(id) ?? []), ...standing])
  }
  return out
}
