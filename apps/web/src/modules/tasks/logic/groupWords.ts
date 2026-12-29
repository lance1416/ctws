import { tasksWord } from './tasksWord'

/** What an Undo of several says when some were changed since and stay as they are. */
export function putBackWords(back: number, changed: number): string {
  if (back > 0) return `${back} put back, ${changed} changed since`
  return changed === 1
    ? 'Nothing put back, it was changed since'
    : `Nothing put back, all ${changed} changed since`
}

/** "2 of 8 tasks couldn’t be saved"; of one alone, what a single change says. */
export const notSavedWords = (failed: number, all: number): string | undefined =>
  all === 1 ? undefined : `${failed} of ${tasksWord(all)} couldn’t be saved`
