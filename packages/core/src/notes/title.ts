const words = { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' } as const
const inYear = new Intl.DateTimeFormat('en-US', words)
const withYear = new Intl.DateTimeFormat('en-US', { ...words, year: 'numeric' })
const short = { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' } as const
const shortInYear = new Intl.DateTimeFormat('en-US', short)
const shortWithYear = new Intl.DateTimeFormat('en-US', { ...short, year: 'numeric' })

const sameYear = (day: string, today: string) => day.slice(0, 4) === today.slice(0, 4)
const noon = (day: string) => new Date(`${day}T12:00:00Z`)

/**
 * A day's note has no other name: "Notes on Thursday, October 22", with the year when it is not
 * that of `today`. Days are `YYYY-MM-DD`. The web and the server both name it by this.
 */
export function dayNoteTitle(day: string, today: string): string {
  return `Notes on ${(sameYear(day, today) ? inYear : withYear).format(noon(day))}`
}

/** The same name where a list of days has little room: "Thu, Oct 22", the year as above. */
export function dayNoteShortTitle(day: string, today: string): string {
  return (sameYear(day, today) ? shortInYear : shortWithYear).format(noon(day))
}
