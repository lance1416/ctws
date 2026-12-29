import type { ReadingStatus } from '@ctws/contracts'
import { shortDay, unbroken } from '../../../platform/time/dates'
import { DoneIcon, EditIcon, KIND_ICON, NewIcon } from '../../../platform/ui/icons'
import type { ChangeLine } from '../../../shell/contract'
import { ThingNamed } from '../../../shell/timeline'

const text = (v: unknown): string | null => (typeof v === 'string' && v !== '' ? v : null)
const field = (payload: unknown, key: string): unknown =>
  typeof payload === 'object' && payload !== null ? (payload as Record<string, unknown>)[key] : null

/** What a status became, as the line says it. */
const BECAME: Record<ReadingStatus, string> = {
  todo: 'Back to read',
  reading: 'Started reading',
  done: 'Finished',
  dropped: 'Dropped',
}

/**
 * A reading item's changes on its timeline: "Added", "Started reading", "Finished",
 * "Renamed from …", "Finish by Oct 3", "Recommended by Mira Chen". Which project it moved to says nothing here: its head says.
 */
export function describeReadingChange(
  event: { type: string; payload: unknown },
  _timeZone: string,
  today: string,
): ChangeLine | null {
  const was = field(event.payload, 'from')
  const now = field(event.payload, 'to')
  switch (event.type) {
    case 'created':
      return { mark: <NewIcon size={14} />, text: 'Added' }
    case 'field_changed': {
      const which = text(field(event.payload, 'field'))
      if (which === 'status') {
        const to = text(now) as ReadingStatus | null
        if (!to || !(to in BECAME)) return null
        const Mark = to === 'done' ? DoneIcon : KIND_ICON.reading
        return { mark: <Mark size={14} />, text: BECAME[to] }
      }
      if (which === 'title') {
        const old = text(was)
        return old ? { mark: <EditIcon size={14} />, text: `Renamed from “${old}”` } : null
      }
      if (which === 'recommendedBy') {
        const to = text(field(event.payload, 'toName'))
        const from = text(field(event.payload, 'fromName'))
        const Mark = KIND_ICON.person
        const who = (id: unknown, name: string) => (
          <ThingNamed type="person" id={text(id)}>
            {name}
          </ThingNamed>
        )
        if (to) return { mark: <Mark size={14} />, text: <>Recommended by {who(now, to)}</> }
        return from
          ? { mark: <Mark size={14} />, text: <>No longer recommended by {who(was, from)}</> }
          : null
      }
      if (which === 'planOn') {
        const day = text(now)
        return {
          mark: <EditIcon size={14} />,
          text: day ? `Finish by ${unbroken(shortDay(day, today))}` : 'No day to finish by',
        }
      }
      return null
    }
    default:
      return null
  }
}
