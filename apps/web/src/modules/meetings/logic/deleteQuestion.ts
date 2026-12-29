/**
 * What deleting a meeting asks. A series counts the meetings it has already held, which go with
 * it; their notes stay. A one-off says its notes stay only when it has some.
 */
export function deleteQuestion({
  title,
  repeats,
  held,
  hasNotes,
  links,
}: {
  title: string
  repeats: boolean
  /** How many of a series' meetings have already been held: cancelled ones not counted. */
  held: number
  hasNotes: boolean
  /** What it says of the links that go; '' for none. */
  links: string
}): string {
  const ask = `Delete ${title}?`
  if (!repeats)
    return hasNotes
      ? `${ask} The meeting goes.${links} Its notes stay, as notes on their own.`
      : `${ask} The meeting goes.${links}`
  if (held === 0) return `${ask} The series goes.${links}`
  const meetings = held === 1 ? '1 meeting' : `${held} meetings`
  return `${ask} The series goes, with the ${meetings} already held.${links} Their notes stay, as notes on their own.`
}

/** Before one meeting of a series is cancelled. */
export const cancelOneQuestion = (title: string, date: string) =>
  `Cancel ${title} on ${date}? The others stay.`

/** Before a series is ended at one of its dates, with `earlier` meetings before it. */
export function endHereQuestion(title: string, date: string, earlier: number): string {
  const stays =
    earlier === 1
      ? 'The earlier one stays, with its notes.'
      : `The ${earlier} earlier ones stay, with their notes.`
  return `End ${title}? ${date} and all later ones go. ${stays}`
}
