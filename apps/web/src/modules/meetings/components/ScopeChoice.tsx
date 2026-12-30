import type { MeetingOccurrence } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { shortDay, weekdayDay } from '../../../platform/time/dates'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { Button } from '../../../platform/ui/Button'
import { Modal } from '../../../platform/ui/Modal'
import { usePhone } from '../../../platform/ui/phone'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { earlierQuery, type EditScope, lostQuery, seriesEndQuery } from '../api'
import { meetingValues } from '../hooks/useMeetingForm'
import { type FieldsChange, lostBodyOf } from '../logic/changeMeeting'
import { dayOf } from '../logic/dayOf'
import { lostWords } from '../logic/lostWords'

const QUESTION = 'This meeting repeats. Change which?'

/** Asked after a value of a repeating meeting is written, before anything is saved. */
export function ScopeChoice({
  meeting: m,
  canBeOne,
  change,
  onPick,
  onCancel,
}: {
  meeting: MeetingOccurrence
  canBeOne: boolean
  change: FieldsChange
  onPick: (scope: EditScope) => void
  onCancel: () => void
}) {
  const today = useAccountToday()
  const zone = useTimeZone()
  const phone = usePhone()
  const day = dayOf(m, zone)
  const earlier = useQuery(earlierQuery(m.meetingId, day))
  // "The whole series" changes this part of it: earlier parts stay as they were.
  const first = earlier.data?.findLast((o) => o.meetingId === m.meetingId) ?? m
  // Nor does either change reach the parts that take over later.
  const next = useQuery(seriesEndQuery(m.meetingId)).data?.next
  const until = next && shortDay(next, today)
  const choices: { value: EditScope; label: string; note: string }[] = [
    ...(canBeOne
      ? [{ value: 'one' as const, label: 'Only this one', note: weekdayDay(day, today) }]
      : []),
    {
      value: 'following',
      label: 'This one and every one after',
      note: until ? `Before ${until}` : 'Earlier ones stay as they were',
    },
    {
      value: 'all',
      label: 'The whole series',
      note: earlier.isSuccess
        ? `Since ${shortDay(dayOf(first, zone), today)}${until ? `, before ${until}` : ''}`
        : 'Every one of them',
    },
  ]
  const [scope, setScope] = useState<EditScope>(canBeOne ? 'one' : 'following')
  const chosen = useRef<HTMLInputElement>(null)
  const lost = useQuery(lostQuery(m.meetingId, lostBodyOf(m, change(meetingValues(m)), scope)))
  const words =
    lost.isError || lost.isPaused
      ? 'Couldn’t check the dates moved or cancelled on their own. The change may undo them.'
      : lost.data && lostWords(lost.data)
  const form = (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        onPick(scope)
      }}
      className="flex flex-col gap-3 px-4 pt-1 pb-4"
    >
      <div role="radiogroup" aria-label="Change which" className="flex flex-col gap-1">
        {choices.map((c) => (
          <label
            key={c.value}
            className="flex cursor-pointer items-start gap-3 rounded-control px-3 py-2 has-[:checked]:bg-select hover:bg-hover max-lg:min-h-11"
          >
            <input
              ref={scope === c.value ? chosen : undefined}
              type="radio"
              name="scope"
              value={c.value}
              checked={scope === c.value}
              onChange={() => setScope(c.value)}
              className="mt-1 size-4 accent-ink"
            />
            <span className="flex flex-col">
              <span className="text-ui text-ink">{c.label}</span>
              <span className="text-meta text-muted">{c.note}</span>
            </span>
          </label>
        ))}
      </div>
      <p role="status" className="px-3 text-ui text-ink empty:hidden">
        {words}
      </p>
      {/* On a phone one over the other, the change first. */}
      <div className="flex justify-end gap-2 max-lg:flex-col-reverse">
        <Button look={phone ? 'secondary' : 'quiet'} onClick={onCancel} className="justify-center">
          Cancel
        </Button>
        <Button look="primary" type="submit" disabled={lost.isLoading} className="justify-center">
          Change
        </Button>
      </div>
    </form>
  )
  if (phone)
    return (
      <BottomSheet title={QUESTION} onClose={onCancel} close={false} initialFocus={chosen}>
        {form}
      </BottomSheet>
    )
  return (
    <Modal title={QUESTION} onClose={onCancel} dismissLabel={null} initialFocus={chosen} narrow>
      {form}
    </Modal>
  )
}
