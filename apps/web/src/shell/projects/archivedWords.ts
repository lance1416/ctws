import type { Repeating } from '../contract'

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

/** The open tasks an archived project keeps out of sight, or null when it has none. */
export function tasksOutOfSight(open: number): string | null {
  if (open === 0) return null
  return open === 1
    ? 'Its 1 open task does not show in Today or on the Workbench.'
    : `Its ${open} open tasks do not show in Today or on the Workbench.`
}
