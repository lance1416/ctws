import type { Who } from '@ctws/contracts'
import { avatarInitials, splitName } from '@ctws/core'
import { clockTime } from '@ctws/core/clock'
import { nearDay, shortDay, unbroken, ymd } from '../../platform/time/dates'
import { Avatar } from '../../platform/ui/Avatar'
import { useAccountToday, useMe, useTimeZone } from '../auth'

/** What a thing says of who made it and who changed it last: nobody in a private workspace. */
export type Signed = {
  madeBy: Who | null
  changedBy: Who | null
  createdAt: string
  updatedAt: string
}

/** Somebody as this account calls them: itself “You”. */
export function useNameOf(): (who: Who) => string {
  const me = useMe().data?.id
  return (who) => (who.id === me ? 'You' : who.name)
}

/**
 * Who made a thing and when, and who changed it last: “Created by Maya Lindqvist on Jan 9”. Where
 * it is not known who changed it, nothing is said of the change. With `clock`, a change of today
 * has its time.
 */
export function MadeBy({
  of,
  clock = false,
  className = '',
}: {
  of: Signed
  clock?: boolean
  className?: string
}) {
  const me = useMe().data?.id
  const zone = useTimeZone()
  const today = useAccountToday()
  const { madeBy, changedBy } = of
  if (!madeBy && !changedBy) return null
  const name = (who: Who) => (who.id === me ? 'you' : who.name)
  const on = (at: string, withTime = false) => {
    const day = ymd(new Date(at), zone)
    const near = nearDay(day, today)?.toLowerCase()
    if (!near) return `on ${unbroken(shortDay(day, today))}`
    return withTime && day === today ? unbroken(`${near}, ${clockTime(new Date(at), zone)}`) : near
  }
  return (
    <p data-made-by className={`flex min-w-0 flex-wrap gap-x-4 text-meta text-muted ${className}`}>
      {madeBy && (
        <span className="min-w-0 wrap-anywhere">
          {`Created by ${name(madeBy)} ${on(of.createdAt)}`}
        </span>
      )}
      {changedBy && (
        <span className="min-w-0 wrap-anywhere">
          {`Last changed by ${name(changedBy)} ${on(of.updatedAt, clock)}`}
        </span>
      )}
    </p>
  )
}

/** Who did something, beside it: the photo or the initials, and the name. */
export function DoneBy({ who }: { who: Who }) {
  const nameOf = useNameOf()
  return (
    <span className="flex min-w-0 items-center gap-1.5 text-meta text-ink">
      <WhoMark who={who} />
      <span title={who.name} className="truncate">
        {nameOf(who)}
      </span>
    </span>
  )
}

export const WhoMark = ({ who }: { who: Who }) => (
  <Avatar initials={avatarInitials(splitName(who.name))} photo={who.avatarId} size={20} />
)
