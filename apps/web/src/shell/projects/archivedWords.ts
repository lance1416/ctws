import { weekdayDay } from '../../platform/time/dates'
import type { Repeating } from '../contract'
import { backWords } from '../deletions'

/** What goes on repeating in an archived project, or null: the one named, more counted. */
export function stillRepeats(
  repeating: readonly Repeating[],
  { often = false }: { often?: boolean } = {},
): string | null {
  const [one] = repeating
  if (!one) return null
  if (repeating.length > 1) return `${repeating.length} meetings still repeat.`
  return `“${one.title}” still repeats${often && one.every ? `, ${one.every}` : ''}.`
}

/** Before what still repeats ends: which ones go, and that the earlier ones stay. */
export function endQuestion(repeating: readonly [Repeating, ...Repeating[]], today: string) {
  const [one] = repeating
  if (repeating.length > 1) {
    const titles = repeating.map((r) => r.title)
    const shown = titles.length > 3 ? [...titles.slice(0, 2), `${titles.length - 2} more`] : titles
    const names = `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)!}`
    const kept = repeating.some((r) => r.earlier > 0) ? ' The earlier ones stay.' : ''
    return `End ${repeating.length} series? All later dates of ${names} go.${kept} ${backWords('meeting', 'them')}`
  }
  const stay =
    one.earlier === 0
      ? ''
      : one.earlier === 1
        ? ' The earlier one stays.'
        : ` The ${one.earlier} earlier ones stay.`
  return `End ${one.title}? ${weekdayDay(one.next, today)} and all later ones go.${stay} ${backWords('meeting', 'them')}`
}

/** The open tasks an archived project keeps out of sight, or null when it has none. */
export function tasksOutOfSight(open: number): string | null {
  if (open === 0) return null
  return open === 1
    ? 'Its 1 open task does not show in Today or on the Workbench.'
    : `Its ${open} open tasks do not show in Today or on the Workbench.`
}
