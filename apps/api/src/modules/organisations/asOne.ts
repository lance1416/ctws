import type { Organisation } from './tables'

type Details = Pick<Organisation, 'type' | 'website' | 'city' | 'cityKey' | 'note'>

type Reminder = { onDay: string; why: string | null }

/** One website written two ways: with `www.` or not, http or https, a slash at its end or not. */
const bare = (website: string) =>
  website
    .toLowerCase()
    .replace(/^https?:\/\/(www\.)?/, '')
    .replace(/\/$/, '')

const isSameCity = (a: Details, b: Details) =>
  a.city?.toLowerCase() === b.city?.toLowerCase() &&
  (a.cityKey === null || b.cityKey === null || a.cityKey === b.cityKey)

/** With its region and country where it has the other's name: "Cambridge, Massachusetts, US". */
const cityWords = (gone: Details, kept: Details) =>
  gone.cityKey && gone.city?.toLowerCase() === kept.city?.toLowerCase()
    ? [gone.city, ...gone.cityKey.split('|').slice(1)].filter(Boolean).join(', ')
    : gone.city

/**
 * What `fold` leaves out of two reminders, since a thing has one: the later day with its line, or
 * the other line of one day.
 */
export function reminderLeftOut(kept: Reminder | null, gone: Reminder | null): string | null {
  if (!kept || !gone) return null
  const [stays, goes] = gone.onDay < kept.onDay ? [gone, kept] : [kept, gone]
  if (goes.onDay === stays.onDay && (goes.why === null || goes.why === (stays.why ?? goes.why)))
    return null
  const day = new Date(goes.onDay).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    timeZone: 'UTC',
  })
  return `Also: a reminder on ${day}${goes.why ? `, ${goes.why}` : ''}`
}

/**
 * What two organisations say, as one: each value of the one that stays, or of the other where that
 * has none. The notes follow each other, and after them comes a line for each value that had no
 * place, and what else was `leftOut`, so that nothing goes unsaid.
 */
export function asOne(kept: Details, gone: Details, leftOut: string | null = null): Details {
  const also: string[] = []
  if (gone.type && kept.type && gone.type.toLowerCase() !== kept.type.toLowerCase())
    also.push(`Also: ${gone.type}`)
  if (gone.website && kept.website && bare(gone.website) !== bare(kept.website))
    also.push(`Also: ${gone.website}`)
  const isCityLeft = gone.city !== null && kept.city !== null && !isSameCity(gone, kept)
  if (isCityLeft) also.push(`Also in ${cityWords(gone, kept)}`)
  if (leftOut) also.push(leftOut)
  const [note, other] = [kept.note?.trimEnd() ?? '', gone.note?.trimEnd() ?? '']
  const notes = [note, ...(other === note ? [] : [other]), also.join('\n\n')].filter(
    (s) => s !== '',
  )
  // As it is where nothing is added to it.
  const isAdded = notes.length > (note === '' ? 0 : 1)
  return {
    type: kept.type ?? gone.type,
    website: kept.website ?? gone.website,
    city: kept.city ?? gone.city,
    cityKey: kept.cityKey ?? (isCityLeft ? null : gone.cityKey),
    note: isAdded ? notes.join('\n\n') : kept.note,
  }
}
