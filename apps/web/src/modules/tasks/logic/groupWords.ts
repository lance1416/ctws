import { tasksWord } from './tasksWord'

/** What an Undo of several says when some were changed since and stay as they are. */
export function putBackWords(back: number, changed: number): string {
  if (back > 0) return `${back} put back, ${changed} changed since`
  return changed === 1
    ? 'Nothing put back, it was changed since'
    : `Nothing put back, all ${changed} changed since`
}

/** A task that an Undo left, in a team: who changed it, where that is known. */
export type LeftAsIs = { title: string; by: string | null; isGone: boolean }

/** The same in a team, where somebody else may have changed them. */
export function leftWords(back: number, left: readonly LeftAsIs[]): string {
  const [one] = left
  const after = (() => {
    if (left.length === 1 && one) {
      if (one.by !== null) return `${one.by} changed “${one.title}”`
      return `“${one.title}” was ${one.isGone ? 'deleted' : 'changed'}`
    }
    if (one && one.by !== null && left.every(({ by }) => by === one.by))
      return `${one.by} changed ${tasksWord(left.length)}`
    return `${tasksWord(left.length)} were changed`
  })()
  return `${back > 0 ? `${back} put back` : 'Nothing put back'}. ${after} after you.`
}

/** "2 of 8 tasks couldn’t be saved"; of one alone, what a single change says. */
export const notSavedWords = (failed: number, all: number): string | undefined =>
  all === 1 ? undefined : `${failed} of ${tasksWord(all)} couldn’t be saved`
