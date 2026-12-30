/** The last sentence of a question with no Undo after it. */
const FOR_GOOD = 'This cannot be undone.'

/**
 * What deleting a meeting asks. A series counts the meetings it has already held, which go with
 * it; their notes stay. A one-off says its notes stay only when it has some.
 */
export function deleteQuestion({
  title,
  repeats,
  held,
  hasNotes,
  also,
}: {
  title: string
  repeats: boolean
  /** How many of a series' meetings have already been held: cancelled ones not counted. */
  held: number
  hasNotes: boolean
  /** What it says of the links, reminder and connections that go; '' for none. */
  also: string
}): string {
  const meetings = held === 1 ? '1 meeting' : `${held} meetings`
  const said = !repeats
    ? `The meeting goes.${hasNotes ? ' Its notes stay, as notes on their own.' : ''}`
    : held === 0
      ? 'The series goes.'
      : `The series goes, with the ${meetings} already held. Their notes stay, as notes on their own.`
  return `Delete ${title}? ${said}${also} ${FOR_GOOD}`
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
  return `End ${title}? ${date} and all later ones go. ${stays} ${FOR_GOOD}`
}
