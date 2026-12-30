import type { LastExchange } from '@ctws/contracts'
import { nearDay, shortDay, ymd } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import {
  CHANNEL_ICON,
  type IconComponent,
  KIND_ICON,
  ReceivedIcon,
  SentIcon,
} from '../../../platform/ui/icons'
import { useTimeZone } from '../../../shell/auth'

/** How you were last in touch: a message either way, one in person, or a meeting. */
const HOW: Record<LastExchange['kind'], { icon: IconComponent; tint: string; word: string }> = {
  sent: { icon: SentIcon, tint: 'bg-communication-bg text-communication-t', word: 'Message sent' },
  received: {
    icon: ReceivedIcon,
    tint: 'bg-communication-bg text-communication-t',
    word: 'Message received',
  },
  met: {
    icon: CHANNEL_ICON.in_person,
    tint: 'bg-communication-bg text-communication-t',
    word: 'Met',
  },
  meeting: { icon: KIND_ICON.meeting, tint: 'bg-meeting-bg text-meeting-t', word: 'Met' },
}

/** That, as a tinted mark; on a phone's card only the icon. */
export function TouchMark({ kind }: { kind: LastExchange['kind'] }) {
  const { icon: Icon, tint, word } = HOW[kind]
  return (
    <span
      title={word}
      className={`grid size-6 shrink-0 place-items-center rounded-control ${tint} max-lg:size-4 max-lg:bg-transparent max-lg:text-muted`}
    >
      <Icon size={14} />
      <span className="sr-only">{word}</span>
    </span>
  )
}

/** The day of an exchange, as a row says it: a near day by name, else the date. */
export function useTouchDay() {
  const timeZone = useTimeZone()
  const today = ymd(useNow(), timeZone)
  return (at: string) => {
    const day = ymd(new Date(at), timeZone)
    return nearDay(day, today) ?? shortDay(day, today)
  }
}
