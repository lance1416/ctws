import type { PersonId } from '@ctws/contracts'
import { useEffect } from 'react'
import { usePeople } from '../../people'
import { Button } from '../../../platform/ui/Button'
import { AddAttending } from './AttendingBox'
import { PickMany, PickOne } from '../../../platform/ui/inline'
import { shortDay } from '../../../platform/time/dates'
import { useNow } from '../../../platform/time/useNow'
import { useAccountToday } from '../../../shell/auth'
import { DayField } from '../../../shell/dates'
import { followStart, repeatChoices, repeatLabel } from '../api'
import { lasted } from '../../../platform/time/lengths'
import { cityAndZone, ZONES } from '../logic/timeZones'

// Bare controls shared by New meeting and a meeting's page; label and layout are the caller's.

const LENGTHS = [15, 30, 45, 60, 90, 120]

export function LengthPicker({
  value,
  onPick,
}: {
  value: number
  onPick: (minutes: number) => void
}) {
  return (
    <PickOne
      label="Length"
      value={String(value)}
      choices={(LENGTHS.includes(value) ? LENGTHS : [value, ...LENGTHS].sort((a, b) => a - b)).map(
        (m) => ({ value: String(m), label: lasted(m) }),
      )}
      onPick={(m) => onPick(Number(m))}
    />
  )
}

/** The meeting's zone, not the reader's; the menu names each by the abbreviation it uses now. */
export function ZonePicker({ value, onPick }: { value: string; onPick: (zone: string) => void }) {
  const now = useNow()
  // The meeting's own zone is a choice, on the short list or not: it is not "Not set".
  const zones = ZONES.includes(value) ? ZONES : [value, ...ZONES]
  return (
    <PickOne
      label="Time zone"
      value={value}
      choices={zones.map((z) => ({ value: z, label: cityAndZone(now, z) }))}
      onPick={onPick}
    />
  )
}

/** How it repeats, named after the day `startsLocal` falls on. */
export function RepeatPicker({
  startsLocal,
  today,
  value,
  onPick,
}: {
  startsLocal: string
  today: string
  /** The rule without its ending, or null for once. */
  value: string | null
  onPick: (rule: string | null) => void
}) {
  const choices = repeatChoices(startsLocal)
  // A new start day moves the kind chosen with it: Weekly on Wednesday becomes Weekly on Thursday.
  const moved = followStart(value, startsLocal)
  useEffect(() => {
    if (moved !== value) onPick(moved)
  }, [moved, value, onPick])
  // One the menu does not offer stays a choice.
  const kept = value !== null && !choices.some((c) => c.value === value)
  return (
    <PickOne
      label="Repeats"
      value={value}
      choices={[
        ...choices,
        ...(kept ? [{ value, label: repeatLabel(value, startsLocal, today) }] : []),
      ]}
      onPick={onPick}
    />
  )
}

/** Whether a repeat's last day comes before the day it starts on. */
export const endsEarly = (until: string | null, start: string) => until !== null && until < start

/** The day a repeat stops on, or Never. The input is named by the caller: an id or a label. */
export function EndsPicker({
  until,
  start,
  onChange,
  id,
}: {
  until: string | null
  /** The day it repeats from: it cannot end before. */
  start: string
  onChange: (day: string | null) => void
  id: string
}) {
  const today = useAccountToday()
  return (
    <div className="flex flex-col gap-1">
      <div className="flex items-center gap-2">
        <DayField
          id={id}
          label="Ends"
          toward="coming"
          value={until}
          today={today}
          clearable={false}
          onChange={onChange}
          className="w-44"
        />
        {until ? (
          <Button look="inline" onClick={() => onChange(null)}>
            Never
          </Button>
        ) : (
          <span className="text-ui text-muted">Never</span>
        )}
      </div>
      {endsEarly(until, start) && (
        <p role="alert" className="text-meta text-stop-t">
          It ends before it starts, on {shortDay(start, today)}.
        </p>
      )}
    </div>
  )
}

export function AttendingPicker({
  value,
  onChange,
}: {
  value: PersonId[]
  onChange: (ids: PersonId[]) => void
}) {
  const people = usePeople().data ?? []
  return (
    <PickMany
      label="Attending"
      chosen={value.map((id) => ({
        value: id,
        label: people.find((p) => p.id === id)?.name ?? '',
      }))}
      choices={people.map((p) => ({ value: p.id, label: p.name }))}
      onChange={onChange}
      empty="Nobody yet"
      add={<AddAttending start={value} onSet={onChange} />}
    />
  )
}
