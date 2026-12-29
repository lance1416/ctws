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

/** "Waiting on <task>", or on how many: the line under a row or a card something holds up. */
export function waitingOn(
  blockers: readonly { id: TaskId; title: string }[] | undefined,
): string | null {
  if (!blockers || blockers.length === 0) return null
  return blockers.length === 1
    ? `Waiting on ${blockers[0]!.title}`
    : `Waiting on ${blockers.length} tasks`
}
