import { EditIcon, KIND_ICON, NewIcon } from '../../../platform/ui/icons'
import type { ChangeLine } from '../../../shell/contract'

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const field = (payload: unknown, key: string): unknown =>
  typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>)[key] : null

const PersonIcon = KIND_ICON.person

/** What a field is called on the line. */
const FIELD_WORDS: Record<string, string> = {
  startsLocal: 'Time',
  timeZone: 'Time zone',
  durationMinutes: 'Length',
  rrule: 'Repeat',
  joinUrl: 'Join link',
}

/**
 * A meeting's changes on its timeline: "Added", "Renamed from …", "Time changed". Which project it
 * moved to says nothing here: its head says.
 */
export function describeMeetingChange(event: {
  type: string
  payload: unknown
}): ChangeLine | null {
  if (event.type === 'created') return { mark: <NewIcon size={14} />, text: 'Added' }
  if (event.type !== 'field_changed') return null
  const which = text(field(event.payload, 'field'))
  const mark = <EditIcon size={14} />
  if (which === 'title') {
    const old = text(field(event.payload, 'from'))
    return old ? { mark, text: `Renamed from “${old}”` } : null
  }
  if (which === 'location') {
    const to = text(field(event.payload, 'to'))
    return { mark, text: to ? `Place set to ${to}` : 'Place cleared' }
  }
  if (which === 'attendees') return { mark: <PersonIcon size={14} />, text: 'Who attends changed' }
  if (which === 'members') {
    const to = field(event.payload, 'to')
    const who =
      to === 'team'
        ? 'the whole team'
        : Array.isArray(to) && `${to.length} ${to.length === 1 ? 'person' : 'people'}`
    return who ? { mark: <PersonIcon size={14} />, text: `Who attends changed to ${who}` } : null
  }
  const words = which ? FIELD_WORDS[which] : undefined
  return words ? { mark, text: `${words} changed` } : null
}
