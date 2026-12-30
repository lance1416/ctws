import type { Connection, ConnectionReason, ObjectType } from '@ctws/contracts'
import { monthTitle } from '../../platform/time/dates'

type Named = { type: ObjectType; title: string }
type FieldReason = Extract<ConnectionReason, { how: 'field' }>

const STOOD = { from: 'From', to: 'To', cc: 'Cc', bcc: 'Bcc' } as const

/**
 * Why a thing is among another's connections, a line for each reason there is: a job, "Attending",
 * the words written on it, "Has the task “Pack”". None where the list itself says it, or where it was
 * connected by hand without words. `of` is the thing whose page it is.
 */
export function whyLines(row: Pick<Connection, 'type' | 'title' | 'reasons'>, of: Named): string[] {
  const lines: string[] = []
  const say = (line: string | null) => {
    if (line !== null && !lines.includes(line)) lines.push(line)
  }
  for (const r of row.reasons) {
    if (r.how === 'field') say(fieldWords(r, row, of))
    if (r.how === 'linked' && r.note) say(r.note)
    if (r.how === 'mentioned') say(r.outgoing ? 'Mentioned in the notes here' : 'Mentioned')
  }
  for (const line of throughWords(row)) say(line)
  return lines
}

function fieldWords(r: FieldReason, row: Named, of: Named): string | null {
  switch (r.field) {
    case 'project':
    case 'member':
      // The list is the project's, or the group is Projects: that says it.
      return null
    case 'parent':
      return 'The task above'
    case 'subtask':
      return 'Subtask'
    case 'waiting-on':
      return 'To be done first'
    case 'waited-on-by':
      return 'Waits for this'
    case 'attending':
      return 'Attending'
    case 'works-at':
      return jobWords(r)
    case 'recommended':
      return row.type === 'person' ? 'Recommended it' : `Recommended by ${of.title}`
    case 'party':
      // The message names the other: said from whichever end is not the message.
      return stood(r.partyRole, [row.type === 'communication' ? of.title : row.title])
    case 'thread':
      return 'In the same thread'
    case 'note-on':
      return row.type === 'note' ? 'Written about it' : 'What the note is about'
  }
}

/** "Recruiter", "Recruiter until March 2026", "Worked there before". */
function jobWords({ jobTitle, to, past }: FieldReason): string {
  if (!past) return jobTitle ?? 'Works there'
  const until = to ? ` until ${monthTitle(to)}` : ''
  if (jobTitle) return until ? `${jobTitle}${until}` : `${jobTitle} before`
  return until ? `Worked there${until}` : 'Worked there before'
}

const stood = (role: keyof typeof STOOD | null, names: readonly string[]) =>
  `${role ? STOOD[role] : 'With'} ${names.join(', ')}`

/** As a message's head has them: From, To, Cc, Bcc, then who was with it. */
const placeOf = (role: keyof typeof STOOD | null) =>
  role ? Object.keys(STOOD).indexOf(role) : Object.keys(STOOD).length

/** The third things between, one line for those that stood the same. */
function throughWords(row: Pick<Connection, 'type' | 'reasons'>): string[] {
  const groups = new Map<
    string,
    { role: keyof typeof STOOD | null; past: boolean; names: string[] }
  >()
  const lines: string[] = []
  const tasks: string[] = []
  for (const r of row.reasons) {
    if (r.how !== 'through') continue
    if (r.via.type === 'task') {
      tasks.push(r.via.title)
      continue
    }
    if (r.via.type !== 'person') {
      lines.push(`Through ${r.via.title}`)
      continue
    }
    const key = `${r.partyRole ?? ''}:${r.past}`
    const group = groups.get(key) ?? { role: r.partyRole, past: r.past, names: [] }
    group.names.push(r.via.title)
    groups.set(key, group)
  }
  if (tasks.length === 1) lines.push(`Has the task “${tasks[0]}”`)
  if (tasks.length > 1) lines.push(`Has ${tasks.length} tasks connected here`)
  const met = row.type === 'meeting' || row.type === 'communication'
  const inOrder = [...groups.values()].sort((a, b) => placeOf(a.role) - placeOf(b.role))
  const people = inOrder.map(
    ({ role, past, names }) =>
      (met ? stood(role, names) : `Through ${names.join(', ')}`) +
      (past ? ', who worked there then' : ''),
  )
  // Who a message went between is one line, as its head says it.
  if (met && people.length > 0) lines.push(people.join(', '))
  else lines.push(...people)
  return lines
}

/** The third things a row is there through, to open: it has no Disconnect of its own. */
export const viasOf = (row: Pick<Connection, 'reasons'>) =>
  row.reasons.flatMap((r) => (r.how === 'through' ? [r.via] : []))
