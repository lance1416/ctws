import type { TaskId } from '@ctws/contracts'
/** "Blocked by “<task>” and 2 more": names the first blocker and counts the rest. */
export function blockedLabel(
  blockers: readonly { id: TaskId; title: string }[] | undefined,
): string | null {
  if (!blockers || blockers.length === 0) return null
  const [first, ...rest] = blockers
  return rest.length === 0
    ? `Blocked by “${first!.title}”`
    : `Blocked by “${first!.title}” and ${blockers.length - 1} more`
}

/** What an unfinished task waits on: the first by name and how many more, and every name. */
export type Waiting = {
  first: string
  /** "and 2 more", or null for one. */
  more: string | null
  /** The names after the first. */
  rest: string
  /** The line with every name. */
  whole: string
}

export function waitingOn(
  blockers: readonly { id: TaskId; title: string }[] | undefined,
): Waiting | null {
  if (!blockers || blockers.length === 0) return null
  const [first, ...rest] = blockers.map((b) => b.title)
  const names = rest.join(', ')
  return {
    first: `Waiting on ${first!}`,
    more: rest.length === 0 ? null : `and ${rest.length} more`,
    rest: names,
    whole: `Waiting on ${first!}${names && `, ${names}`}`,
  }
}
