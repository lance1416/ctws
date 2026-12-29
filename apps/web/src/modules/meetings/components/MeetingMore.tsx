import type { MeetingOccurrence } from '@ctws/contracts'
import { addDays } from '@ctws/core/day'
import * as DropdownMenu from '@radix-ui/react-dropdown-menu'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { problemText } from '../../../platform/http/api'
import { weekdayDay } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { DeleteConfirm } from '../../../platform/ui/DeleteConfirm'
import { MoreIcon } from '../../../platform/ui/icons'
import { MenuContent } from '../../../platform/ui/MenuContent'
import { MENU_ITEM, MENU_SURFACE } from '../../../platform/ui/menuSurface'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { useLinksLost } from '../../../shell/links'
import { RemindItem } from '../../../shell/reminders'
import { useForgetRecent } from '../../../shell/search'
import { cancelMeeting, earlierQuery, type EditScope, meetingKeys } from '../api'
import { dayOf } from '../logic/dayOf'
import { cancelOneQuestion, deleteQuestion, endHereQuestion } from '../logic/deleteQuestion'

/**
 * A meeting's "…": a reminder, and for one of a series, the three ways to end some of it. Each asks
 * first, naming what goes and what stays.
 */
export function MeetingMore({
  meeting: m,
  className = '',
  onGone,
}: {
  meeting: MeetingOccurrence
  className?: string | undefined
  /**
   * Done. `last` is the meeting before this one, which stays; null where nothing came before it or
   * the whole series went.
   */
  onGone: (scope: EditScope, last: MeetingOccurrence | null) => void
}) {
  const [asking, setAsking] = useState<EditScope | null>(null)
  const today = useAccountToday()
  const zone = useTimeZone()
  const now = useNow()
  const forget = useForgetRecent()
  const day = dayOf(m, zone)
  const repeats = m.rrule !== null
  const earlier = useQuery({ ...earlierQuery(m.meetingId, day), enabled: repeats })
  // What the whole series' deletion takes with it, for its question.
  const upToToday = useQuery({
    ...earlierQuery(m.meetingId, addDays(today, 1)),
    enabled: repeats && asking === 'all',
  })
  const links = useLinksLost('meeting')
  const end = useMutation({
    mutationFn: (scope: EditScope) => cancelMeeting(m.meetingId, scope, m.recurrenceId),
    meta: { changes: ['meeting'], awaits: [meetingKeys.all], ownsError: true },
    onSuccess: (_, scope) => {
      if (scope === 'all') forget('meeting', m.meetingId)
      onGone(scope, scope === 'following' ? (earlier.data?.[0] ?? null) : null)
    },
  })
  const date = weekdayDay(day, today)
  // Ending here is for what has not been held: every meeting held stays. With none before it,
  // ending here would be deleting the series.
  const canEndHere = new Date(m.endsAt) > now && (earlier.data?.length ?? 0) > 0
  const QUESTIONS = {
    one: { confirm: 'Cancel this one', message: () => cancelOneQuestion(m.title, date) },
    following: {
      confirm: 'End the series',
      message: () => endHereQuestion(m.title, date, earlier.data?.length ?? 0),
    },
    all: {
      confirm: 'Delete the series',
      message: () =>
        upToToday.data && links.lost !== null
          ? deleteQuestion({
              title: m.title,
              repeats: true,
              held: upToToday.data.filter((o) => new Date(o.startsAt) <= now).length,
              hasNotes: false,
              links: links.lost,
            })
          : null,
    },
  }
  const ask = asking && QUESTIONS[asking]
  const item = (scope: EditScope, label: string, tone = '') => (
    <DropdownMenu.Item
      onSelect={() => {
        setAsking(scope)
        if (scope === 'all') links.ask(m.meetingId)
      }}
      className={`${MENU_ITEM} ${tone}`}
    >
      {label}
    </DropdownMenu.Item>
  )
  return (
    <>
      <DropdownMenu.Root modal={false}>
        <DropdownMenu.Trigger
          aria-label="More"
          title="More"
          className={`${ICON_BUTTON} shrink-0 ${className}`}
        >
          <MoreIcon size={16} aria-hidden="true" />
        </DropdownMenu.Trigger>
        <DropdownMenu.Portal>
          <MenuContent align="end" sideOffset={4} className={MENU_SURFACE}>
            <RemindItem thing={{ type: 'meeting', id: m.meetingId, title: m.title }} />
            {repeats && (
              <>
                <DropdownMenu.Separator className="my-1 h-px bg-line" />
                {item('one', 'Cancel this one…')}
                {canEndHere && item('following', 'End the series here…')}
                <DropdownMenu.Separator className="my-1 h-px bg-line" />
                {item('all', 'Delete the whole series…', 'text-stop-t')}
              </>
            )}
          </MenuContent>
        </DropdownMenu.Portal>
      </DropdownMenu.Root>
      {ask && (
        <DeleteConfirm
          label={ask.confirm}
          message={ask.message() ?? `${ask.confirm}…`}
          confirm={ask.confirm}
          back="Keep it"
          busy={end.isPending || ask.message() === null}
          onConfirm={() => end.mutate(asking, { onSettled: () => setAsking(null) })}
          onCancel={() => setAsking(null)}
        />
      )}
      {end.isError && (
        <p role="alert" className="w-full text-ui text-stop-t">
          {problemText(end.error)}
        </p>
      )}
    </>
  )
}
