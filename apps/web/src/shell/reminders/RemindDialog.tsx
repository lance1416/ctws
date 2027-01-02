import { addMonths } from '@ctws/core/day'
import { addDays } from '@ctws/core'
import { useQuery } from '@tanstack/react-query'
import { useState, type FormEvent } from 'react'
import { OneLine } from '../../platform/ui/OneLine'
import { nextMonday, weekdayDay } from '../../platform/time/dates'
import { refusedText } from '../../platform/forms/useSentText'
import { isUnread } from '../../platform/http/gone'
import { BlockFailed } from '../../platform/ui/Block'
import { DialogFooter } from '../../platform/ui/DialogFooter'
import { label as LABEL, textbox } from '../../platform/ui/formStyles'
import { RemindIcon } from '../../platform/ui/icons'
import { Modal } from '../../platform/ui/Modal'
import { useAccountToday } from '../auth'
import { DayGrid, monthOf } from '../dates/grids'
import { OpenedBy } from '../shortcuts/OpenedBy'
import { reminderOfQuery, type Reminded, type Set } from './api'
import { turnOf, useReminderWrites } from './writes'

/** The days a press away, from today. */
const QUICK: { label: string; day: (today: string) => string }[] = [
  { label: 'Tomorrow', day: (t) => addDays(t, 1) },
  { label: 'In 3 days', day: (t) => addDays(t, 3) },
  { label: 'Next week', day: nextMonday },
  { label: 'In a month', day: (t) => addMonths(t, 1) },
]

/**
 * Remind me about a thing: a day from today on, and a line of why. The thing's reminder, when it
 * has one, is what the dialog opens on; saving replaces it.
 */
export function RemindDialog({
  thing,
  title,
  press,
  onClose,
}: {
  thing: Reminded
  /** What the thing is called. */
  title: string
  /** The single key it was opened with, if one was. */
  press: string | null
  onClose: () => void
}) {
  const had = useQuery(reminderOfQuery(thing))
  const heading = `Remind me about ${title}`
  return (
    <Modal title={heading} onClose={onClose} picker>
      {isUnread(had) ? (
        // Not the empty form: saved, it would replace the reminder that could not be read.
        <BlockFailed what="reminder" onRetry={() => void had.refetch()} />
      ) : had.data === undefined ? (
        <div className="h-96" />
      ) : (
        <RemindForm
          thing={had.data?.on ?? thing}
          heading={heading}
          had={had.data}
          press={press}
          onClose={onClose}
        />
      )}
    </Modal>
  )
}

function RemindForm({
  thing,
  heading,
  had,
  press,
  onClose,
}: {
  thing: Reminded
  heading: string
  had: Set | null
  press: string | null
  onClose: () => void
}) {
  const today = useAccountToday()
  const writes = useReminderWrites()
  const [day, setDay] = useState<string | null>(had?.onDay ?? null)
  const [month, setMonth] = useState(monthOf(had?.onDay ?? today))
  // One that was refused is there to be sent again.
  const [why, setWhy] = useState(() => refusedText(turnOf(thing)) ?? had?.why ?? '')
  const pick = (d: string) => {
    setDay(d)
    setMonth(monthOf(d))
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!day) return
    const reason = why.trim() || null
    if (writes.set(thing, { onDay: day, why: reason }, reason !== (had?.why ?? null))) onClose()
  }
  return (
    <form
      onSubmit={submit}
      noValidate
      aria-label={heading}
      className="flex flex-col gap-3 p-3.5 [--foot:--spacing(3.5)]"
    >
      <p aria-hidden="true" className="flex items-center gap-2 text-ui font-medium text-ink">
        <RemindIcon size={14} className="shrink-0" />
        <OneLine>{heading}</OneLine>
      </p>
      <div className="flex flex-wrap gap-1.5">
        {QUICK.map((q) => {
          const d = q.day(today)
          return (
            <button
              key={q.label}
              type="button"
              aria-pressed={d === day}
              onClick={() => pick(d)}
              className="h-7 rounded-control border border-line-strong px-2.5 text-meta text-ink hover:bg-hover aria-pressed:bg-select aria-pressed:font-medium max-lg:tap"
            >
              {q.label}
            </button>
          )
        })}
      </div>
      <DayGrid
        month={month}
        setMonth={setMonth}
        value={day}
        today={today}
        from={today}
        accent="bg-ink"
        onPick={setDay}
      />
      <p className="text-meta text-muted">You see it in Today on that day</p>
      <label className="flex flex-col gap-1">
        <span className={LABEL}>Reason (optional)</span>
        <input
          value={why}
          onChange={(e) => setWhy(e.target.value)}
          maxLength={200}
          className={`w-full bg-panel ${textbox}`}
        />
      </label>
      <DialogFooter
        title="Remind me"
        submit="Remind me"
        disabled={day === null}
        onCancel={onClose}
        hint={
          <span data-remind-day className="text-ui text-muted">
            {day && weekdayDay(day, today)}
          </span>
        }
      />
      {press && <OpenedBy press={press} onLeave={onClose} className="border-t border-line pt-3" />}
    </form>
  )
}
