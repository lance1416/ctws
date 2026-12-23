const words = { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' } as const
const inYear = new Intl.DateTimeFormat('en-US', words)
const withYear = new Intl.DateTimeFormat('en-US', { ...words, year: 'numeric' })

/**
 * A day's note has no other name: "Notes on Thursday, October 22", with the year when it is not
 * that of `today`. Days are `YYYY-MM-DD`. The web and the server both name it by this.
 */
export function dayNoteTitle(day: string, today: string): string {
  const format = day.slice(0, 4) === today.slice(0, 4) ? inYear : withYear
  return `Notes on ${format.format(new Date(`${day}T12:00:00Z`))}`
}
