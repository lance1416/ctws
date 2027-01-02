import {
  type DeletedKind,
  type Deletion,
  DELETION_REFUSALS,
  RESTORE_DAYS,
  type RestoredResponse,
} from '@ctws/contracts'
import { ApiError } from '../../platform/http/api'
import { weekdayDay } from '../../platform/time/dates'
import type { Said } from '../../platform/ui/undo'
import { countWords } from '../lists'

/**
 * The last sentence of the question before a delete: that the thing can come back. `them` for
 * a person, and for several at once.
 */
export const backWords = (it: 'it' | 'them' = 'it'): string =>
  `You can get ${it} back for ${RESTORE_DAYS} days.`

/** Each kind as a row, a filter and a sentence say it. */
export const DELETED_WORDS: Record<DeletedKind, { one: string; many: string; this: string }> = {
  task: { one: 'Task', many: 'Tasks', this: 'task' },
  project: { one: 'Project', many: 'Projects', this: 'project' },
  person: { one: 'Person', many: 'People', this: 'person' },
  organisation: { one: 'Organisation', many: 'Organisations', this: 'organisation' },
  meeting: { one: 'Meeting', many: 'Meetings', this: 'meeting' },
  communication: { one: 'Message', many: 'Messages', this: 'message' },
  reading: { one: 'Reading', many: 'Reading', this: 'item' },
  note: { one: 'Note', many: 'Notes', this: 'note' },
  folder: { one: 'Folder', many: 'Folders', this: 'folder' },
  resource: { one: 'Web link', many: 'Web links', this: 'web link' },
  team: { one: 'Team', many: 'Teams', this: 'team' },
}

/** The kinds in the sidebar's order, then the two that are only in others, and teams. */
export const KINDS = Object.keys(DELETED_WORDS) as DeletedKind[]

/** "Tom Okafor", "Tom Okafor and Mira Chen", "Tom Okafor, Mira Chen and 3 more". */
function listed(names: readonly string[]): string {
  const shown = names.length > 3 ? [...names.slice(0, 2), `${names.length - 2} more`] : names
  return shown.length < 2 ? shown.join('') : `${shown.slice(0, -1).join(', ')} and ${shown.at(-1)}`
}

const fromDay = (from: string, today: string) => `from ${weekdayDay(from.slice(0, 10), today)} on`

/**
 * What was deleted, and from where: "Task in Move to Hackney, with 3 subtasks". What held it has no
 * name once it is itself gone for ever; then only the kind is said.
 */
export function whatWords(d: Deletion, today: string): string {
  const held = d.in?.title ?? ''
  const { one } = DELETED_WORDS[d.type]
  switch (d.type) {
    case 'task': {
      const task = !held ? one : d.in?.type === 'task' ? `Subtask of ${held}` : `Task in ${held}`
      return d.tasks === 0 ? task : `${task}, with ${countWords(d.tasks, 'subtask', 'subtasks')}`
    }
    case 'project':
      return d.tasks === 0 ? one : `${one}, with ${countWords(d.tasks, 'task', 'tasks')}`
    case 'team':
      return d.people === 0 ? one : `${one}, with ${countWords(d.people, 'person', 'people')}`
    case 'note':
      return held ? `${one} ${d.in?.type === 'folder' ? 'in' : 'on'} ${held}` : one
    case 'resource':
      return held ? `${one} on ${held}` : one
    case 'meeting':
      if (d.meeting?.span === 'whole') return `${one}, the whole series`
      return d.meeting?.span === 'end' ? `${one}, ${fromDay(d.meeting.from, today)}` : one
    case 'communication': {
      const who = listed(d.message?.names ?? [])
      if (d.message?.channel === 'call') return who ? `Call with ${who}` : 'Call'
      if (d.message?.channel === 'in_person') return who ? `In person, with ${who}` : 'In person'
      return who ? `${one} ${d.message?.direction === 'sent' ? 'to' : 'from'} ${who}` : one
    }
    default:
      return one
  }
}

/** From this many days on, how long is left is said in amber. */
const SOON = 7
export const isSoon = (days: number): boolean => days <= SOON
/** How long it can still come back: "30 days", and at the end "Last day". */
export const leftWords = (days: number): string =>
  days === 0 ? 'Last day' : countWords(days, 'day', 'days')

const NAME_MAX = 40
const PLACE_MAX = 24
const cut = (words: string, max: number) =>
  words.length > max ? `${words.slice(0, max).trimEnd()}…` : words

const ended = (words: string) => (words.endsWith('…') ? words : `${words}.`)

/** The one sentence on what is not as it was, the weightiest first; null when all is. */
function notAsItWas(r: RestoredResponse, short: boolean): string | null {
  if (r.elsewhere) {
    const { why, lost } = r.elsewhere
    if (why === 'no_subtasks') return 'Its parent task cannot have subtasks now.'
    if (why === 'new_note') return `That ${lost === 'meeting' ? 'meeting' : 'day'} has a new note.`
    if (lost === 'task' && r.type === 'task') return 'Its parent task is gone.'
    if (lost === 'communication' && r.type === 'communication') return 'Its thread is gone.'
    return lost && `Its ${DELETED_WORDS[lost].this} is gone.`
  }
  if (r.renamedFrom !== null)
    return ended(`There is a new ${short ? cut(r.renamedFrom, PLACE_MAX) : r.renamedFrom}`)
  if (r.repeatsNoMore) return 'It does not repeat; the next one does.'
  if (r.personLeft !== null) return `${r.personLeft} left the team, so it has no person.`
  if (r.seriesStays) return 'How it repeats stays as it is now.'
  if (r.leftElsewhere > 0)
    return r.leftElsewhere === 1
      ? '1 note stays where it is now.'
      : `${r.leftElsewhere} notes stay where they are now.`
  if (r.missingConnections > 0)
    return r.missingConnections === 1
      ? '1 connection is missing: the other thing is deleted.'
      : `${r.missingConnections} connections are missing: the other things are deleted.`
  return null
}

/** Back where it was: "Measure the windows in Move to Hackney". */
function inItsPlace(r: RestoredResponse, name: string, place: string | null, today: string) {
  if (r.meeting?.span === 'end') return `${name} ${fromDay(r.meeting.from, today)}`
  if (!place) return name
  const on = r.type === 'resource' || (r.type === 'note' && r.in?.type !== 'folder')
  return `${name} ${on ? 'on' : 'in'} ${place}${r.archived ? ', an archived project' : ''}`
}

/** Where it is now that its own place is no more. */
function inAnother(r: RestoredResponse, name: string, place: string | null) {
  if (r.type === 'communication' && r.elsewhere?.lost === 'communication')
    return `${name} in a new thread`
  if (r.type === 'note' || r.type === 'folder') return `${name} to Notes`
  if (r.type === 'task' && r.elsewhere?.lost === 'project') return `${name} to Inbox`
  return place ? `${name} in ${place}` : name
}

/**
 * What came of a restore: the thing with its place, and at most one sentence on what is not as it
 * was. With that sentence long names are cut, so that it stays in sight; a reader has them whole.
 */
export function restoredWords(
  r: RestoredResponse,
  today: string,
): { said: Said; asItWas: boolean } {
  const sentence = (short: boolean) => {
    const name = short ? cut(r.title, NAME_MAX) : r.title
    const held = r.in?.title ?? null
    const place = short && held ? cut(held, PLACE_MAX) : held
    const rest = notAsItWas(r, short)
    if (rest === null) return `Restored ${inItsPlace(r, name, place, today)}`
    const back = r.elsewhere
      ? inAnother(r, name, place)
      : r.renamedFrom !== null
        ? `${short ? cut(r.renamedFrom, PLACE_MAX) : r.renamedFrom} as ${name}`
        : r.seriesStays
          ? `a part of ${name}`
          : name
    return `Restored ${ended(back)} ${rest}`
  }
  const asItWas = notAsItWas(r, false) === null
  const whole = sentence(false)
  const short = asItWas ? whole : sentence(true)
  return { said: short === whole ? whole : { short, whole }, asItWas }
}

/** Why it does not come back, for good; null where trying again may work. */
export function refusedWords(
  error: unknown,
  name: string,
  owner: string | null,
  gone = goneWords(name),
): string | null {
  if (!(error instanceof ApiError)) return null
  if (error.status === 404) return gone
  const why = {
    [DELETION_REFUSALS.expired]: `The ${RESTORE_DAYS} days of ${name} are over.`,
    [DELETION_REFUSALS.deletedAgain]: `${couldNotRestore(name)} It was deleted again.`,
    [DELETION_REFUSALS.ownerDeleted]: `${couldNotRestore(name)} Restore ${owner ?? 'what it was on'} first.`,
    [DELETION_REFUSALS.ownerGone]: `${couldNotRestore(name)} The page it was on is gone.`,
    [DELETION_REFUSALS.seriesChanged]: `${couldNotRestore(name)} The series was changed since.`,
    [DELETION_REFUSALS.tooOld]: `${couldNotRestore(name)} It was deleted in an older version.`,
  }
  return why[error.type as keyof typeof why] ?? null
}
export const couldNotRestore = (name: string) => `Couldn’t restore ${name}.`
export const goneWords = (name: string) => `${name} is gone for ever.`

/** Before one is deleted for ever. */
export function forEverQuestion(d: Deletion): string {
  if (d.meeting?.span === 'end')
    return `Delete the later dates of ${d.title} for ever? You cannot get them back.`
  const tasks =
    d.type === 'project'
      ? countWords(d.tasks, 'task', 'tasks')
      : countWords(d.tasks, 'subtask', 'subtasks')
  const also = d.tasks === 0 ? '' : ` Its ${tasks} ${d.tasks === 1 ? 'goes' : 'go'} too.`
  const kind = d.meeting?.span === 'whole' ? 'series' : DELETED_WORDS[d.type].this
  return `Delete ${d.title} for ever?${also} You cannot get this ${kind} back.`
}

/** Before all of them are; `hidden` is how many a search or a filter leaves out of sight. */
export function emptyQuestion(all: number, hidden: number): string {
  const also =
    hidden === 0
      ? ''
      : `, also the ${hidden.toLocaleString('en-US')} that ${hidden === 1 ? 'does' : 'do'} not show now`
  return `Delete all ${countWords(all, 'thing', 'things')} for ever${also}? You cannot get them back.`
}

export const emptiedWords = (count: number): string =>
  `${countWords(count, 'thing is', 'things are')} gone for ever.`
