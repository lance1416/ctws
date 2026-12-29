import type { Connection, ConnectionReason, ObjectType } from '@ctws/contracts'
import { monthTitle } from '../../platform/time/dates'

type Named = { type: ObjectType; title: string }
type FieldReason = Extract<ConnectionReason, { how: 'field' }>

const STOOD = { from: 'From', to: 'To', cc: 'Cc', bcc: 'Bcc' } as const

/**
 * Why a thing is among another's connections, a line for each reason there is: a job, "Attending",
 * the words written on it, "Through its task". `of` is the thing whose page it is.
 */
export function whyLines(row: Pick<Connection, 'type' | 'title' | 'reasons'>, of: Named): string[] {
  const lines: string[] = []
  const say = (line: string) => {
    if (!lines.includes(line)) lines.push(line)
  }
  for (const r of row.reasons) {
    if (r.how === 'field') say(fieldWords(r, row, of))
    if (r.how === 'linked' && r.note) say(r.note)
    if (r.how === 'mentioned') say(r.outgoing ? 'Mentioned in the notes here' : 'Mentioned')
  }
  for (const line of throughWords(row)) say(line)
  // Joined by hand with no words of its own: said only when nothing else says why.
  return lines.length > 0 ? lines : ['Linked']
}

function fieldWords(r: FieldReason, row: Named, of: Named): string {
  switch (r.field) {
    case 'project':
    case 'member':
      return 'In the project'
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

/** The third things between, one line for those that stood the same. */
function throughWords(row: Pick<Connection, 'type' | 'reasons'>): string[] {
  const groups = new Map<
    string,
    { role: keyof typeof STOOD | null; past: boolean; names: string[] }
  >()
  const lines: string[] = []
  for (const r of row.reasons) {
    if (r.how !== 'through') continue
    if (r.via.type !== 'person') {
      lines.push(r.via.type === 'task' ? 'Through its task' : `Through ${r.via.title}`)
      continue
    }
    const key = `${r.partyRole ?? ''}:${r.past}`
    const group = groups.get(key) ?? { role: r.partyRole, past: r.past, names: [] }
    group.names.push(r.via.title)
    groups.set(key, group)
  }
  const met = row.type === 'meeting' || row.type === 'communication'
  for (const { role, past, names } of groups.values())
    lines.push(
      (met ? stood(role, names) : `Through ${names.join(', ')}`) +
        (past ? ', who worked there then' : ''),
    )
  return lines
}

/** The third things a row is there through, to open: it has no Disconnect of its own. */
export const viasOf = (row: Pick<Connection, 'reasons'>) =>
  row.reasons.flatMap((r) => (r.how === 'through' ? [r.via] : []))
