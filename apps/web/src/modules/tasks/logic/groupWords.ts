import { tasksWord } from './tasksWord'

/** What an Undo of several says when some were changed since and stay as they are. */
export function putBackWords(back: number, changed: number): string {
  if (back > 0) return `${back} put back, ${changed} changed since`
  return changed === 1
    ? 'Nothing put back, it was changed since'
    : `Nothing put back, all ${changed} changed since`
}

/**
 * Why an Undo left a task, in a team: somebody changed it, `by` where that is known, or deleted it,
 * or deleted the place it came from; or the server refuses for another reason.
 */
export type WhyLeft =
  | { why: 'changed'; by: string | null }
  | { why: 'deleted' | 'place' }
  /** `because` in the server's words. */
  | { why: 'refused'; because: string }
export type LeftAsIs = { title: string } & WhyLeft

/** What a title keeps in a line that goes on after it. */
const TITLE_MAX = 60
const quoted = (title: string) =>
  `“${title.length > TITLE_MAX ? `${title.slice(0, TITLE_MAX).trimEnd()}…` : title}”`

/** What the foot says as the task that is open was deleted by somebody else. */
export const deletedByOther = (title: string) => `${quoted(title)} was deleted.`

/** A refusal's own words, which may come without their full stop. */
const sentence = (words: string) => (words.endsWith('.') ? words : `${words}.`)

/**
 * Repeating tasks are open again, and the next one that each had made stays, as somebody else has
 * changed that, `by` where that is known.
 */
export type NextKept = { title: string; by: string | null }
export function nextKeptWords(kept: readonly NextKept[]): string {
  const [{ title, by }] = kept as [NextKept]
  if (kept.length === 1)
    return `${quoted(title)} is open again. The next one stays too: ${by ?? 'somebody else'} changed it.`
  const who = kept.every((one) => one.by === by) ? by : null
  return `${tasksWord(kept.length)} are open again. Their next ones stay too: ${who ?? 'others'} changed them.`
}

/** That, of one task. */
export function leftOne(left: LeftAsIs): string {
  const title = quoted(left.title)
  switch (left.why) {
    case 'changed':
      return left.by === null
        ? `${title} was changed after you.`
        : `${left.by} changed ${title} after you.`
    case 'deleted':
      return `${title} was deleted after you.`
    case 'place':
      return `${title} stays where it is: the place it came from was deleted.`
    case 'refused':
      return [`${title} stays as it is.`, left.because && sentence(left.because)].join(' ').trim()
  }
}

/** And of several. */
function leftMany(left: readonly LeftAsIs[]): string {
  const tasks = tasksWord(left.length)
  if (left.some(({ why }) => why === 'place' || why === 'refused'))
    return `${tasks} stay as they are.`
  if (left.every(({ why }) => why === 'deleted')) return `${tasks} were deleted after you.`
  const [who, ...others] = new Set(left.map((one) => (one.why === 'changed' ? one.by : null)))
  return who && others.length === 0
    ? `${who} changed ${tasks} after you.`
    : `${tasks} were changed after you.`
}

/** The same in a team, where somebody else may have changed them. */
export function leftWords(back: number, left: readonly LeftAsIs[]): string {
  const [one, ...others] = left
  const why = one && others.length === 0 ? leftOne(one) : leftMany(left)
  return `${back > 0 ? `${back} put back` : 'Nothing put back'}. ${why}`
}

/** "2 of 8 tasks couldn’t be saved"; of one alone, what a single change says. */
export const notSavedWords = (failed: number, all: number): string | undefined =>
  all === 1 ? undefined : `${failed} of ${tasksWord(all)} couldn’t be saved`
