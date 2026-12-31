import type { MeetingOccurrence } from '@ctws/contracts'
import { addDays } from '@ctws/core/day'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { forgetForms } from '../../../platform/forms/saves'
import { refusalText } from '../../../platform/http/retry'
import { weekdayDay } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { DeleteConfirm } from '../../../platform/ui/DeleteConfirm'
import { CancelIcon, DeleteIcon, StopRepeatIcon } from '../../../platform/ui/icons'
import { useUndo } from '../../../platform/ui/undo'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { useSayDeleted } from '../../../shell/deletions'
import { goesWords, useGoes } from '../../../shell/links'
import { useForgetRecent } from '../../../shell/search'
import { ThingMenu } from '../../../shell/thing'
import { cancelMeeting, earlierQuery, type EditScope, meetingKeys, seriesNotesQuery } from '../api'
import { dayOf } from '../logic/dayOf'
import { cancelOneQuestion, deleteQuestion, endHereQuestion } from '../logic/deleteQuestion'
import { occurrencePath } from '../logic/id'

/**
 * A meeting's "…". One that repeats has three ways to end some of it, in place of Delete. Each asks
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
  const notes = useQuery({
    ...seriesNotesQuery(m.meetingId),
    enabled: !repeats && asking === 'all',
  })
  const taken = useGoes('meeting')
  const say = useUndo()
  const sayDeleted = useSayDeleted()
  const end = useMutation({
    mutationFn: (scope: EditScope) => cancelMeeting(m.meetingId, scope, m.recurrenceId),
    meta: { changes: ['meeting'], awaits: [meetingKeys.all], ownsError: true },
    onSuccess: (answer, scope) => {
      setAsking(null)
      if (scope === 'all') {
        forget('meeting', m.meetingId)
        // Not said to be unsaved once there is nothing to save it on.
        forgetForms(`meeting:${m.meetingId}`)
        forgetForms(`connect:${m.meetingId}`)
      }
      if (scope !== 'one')
        sayDeleted({
          id: m.meetingId,
          name: m.title,
          said:
            scope === 'following'
              ? `Ended ${m.title}`
              : `Deleted ${repeats ? 'the series ' : ''}${m.title}`,
          answers: [answer],
        })
      onGone(scope, scope === 'following' ? (earlier.data?.[0] ?? null) : null)
    },
    onError: (e, scope) => {
      setAsking(null)
      say.failed(
        () => end.mutate(scope),
        refusalText(e),
        `Couldn’t ${scope === 'all' ? 'delete' : 'cancel'} ${m.title}.`,
      )
    },
  })
  const date = weekdayDay(day, today)
  // Ending here is for what has not begun: every meeting held stays. With none before it,
  // ending here would be deleting the series.
  const canEndHere = new Date(m.startsAt) > now && (earlier.data?.length ?? 0) > 0
  const QUESTIONS = {
    one: { confirm: 'Cancel this one', message: () => cancelOneQuestion(m.title, date) },
    following: {
      confirm: 'End the series',
      message: () => endHereQuestion(m.title, date, earlier.data?.length ?? 0),
    },
    all: {
      confirm: repeats ? 'Delete the series' : `Delete ${m.title}`,
      message: () =>
        (repeats ? upToToday.data : notes.data) && taken.goes !== null
          ? deleteQuestion({
              title: m.title,
              repeats,
              held: (upToToday.data ?? []).filter((o) => new Date(o.startsAt) <= now).length,
              hasNotes: (notes.data ?? []).length > 0,
              also: goesWords(taken.goes),
            })
          : null,
    },
  }
  const ask = asking && QUESTIONS[asking]
  const start = (scope: EditScope) => () => {
    setAsking(scope)
    if (scope === 'all') taken.ask(m.meetingId)
  }
  return (
    <>
      <ThingMenu
        thing={{ type: 'meeting', id: m.meetingId, title: m.title }}
        to={occurrencePath(m.meetingId, m.recurrenceId)}
        className={className}
        ends={[
          repeats
            ? [
                { label: 'Cancel this one…', icon: CancelIcon, run: start('one') },
                ...(canEndHere
                  ? [
                      {
                        label: 'End the series here…',
                        icon: StopRepeatIcon,
                        run: start('following'),
                      },
                    ]
                  : []),
              ]
            : [],
          [
            {
              label: repeats ? 'Delete the whole series…' : `Delete ${m.title}…`,
              icon: DeleteIcon,
              danger: true,
              run: start('all'),
            },
          ],
        ]}
      />
      {ask && (
        <DeleteConfirm
          label={ask.confirm}
          message={ask.message() ?? `${ask.confirm}…`}
          confirm={ask.confirm}
          back="Keep it"
          busy={end.isPending || ask.message() === null}
          onConfirm={() => end.mutate(asking)}
          onCancel={() => setAsking(null)}
        />
      )}
    </>
  )
}
