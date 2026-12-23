import { addDays, addMonths } from '@ctws/core/day'
import { useState, type RefObject } from 'react'
import { useSaveGate } from '../../../platform/http/online'
import { BottomSheet } from '../../../platform/ui/BottomSheet'
import { GATED } from '../../../platform/ui/buttonStyles'
import { Popover } from '../../../platform/ui/Popover'
import { DayGrid, monthOf } from '../../../shell/dates'

/** The days a press away, from today. */
const QUICK: { label: string; day: (today: string) => string }[] = [
  { label: 'Next week', day: (t) => addDays(t, 7) },
  { label: 'In 2 weeks', day: (t) => addDays(t, 14) },
  { label: 'Next month', day: (t) => addMonths(t, 1) },
]

export const ROW_BUTTON = `inline-flex h-7 items-center gap-1.5 rounded-control border border-line-strong px-2.5 text-meta font-medium text-ink hover:bg-hover max-lg:tap ${GATED}`

/** The days a Later can go to, after today: three a press away, and the month. A press picks. */
function Days({ today, onPick }: { today: string; onPick: (day: string) => void }) {
  const from = addDays(today, 1)
  const [month, setMonth] = useState(monthOf(from))
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-1.5">
        {QUICK.map((q) => (
          <button
            key={q.label}
            type="button"
            onClick={() => onPick(q.day(today))}
            className={ROW_BUTTON}
          >
            {q.label}
          </button>
        ))}
      </div>
      <DayGrid
        month={month}
        setMonth={setMonth}
        value={null}
        today={today}
        from={from}
        onPick={onPick}
      />
    </div>
  )
}

/**
 * Later on a row, and the days it opens under the row, in line with the row's end: drawn over the
 * page, as the block or list the row is in would cut it off.
 */
export function LaterButton({
  name,
  today,
  row,
  open,
  setOpen,
  onPick,
}: {
  name: string
  today: string
  row: RefObject<HTMLElement | null>
  open: boolean
  setOpen: (open: boolean) => void
  onPick: (day: string) => void
}) {
  const save = useSaveGate()
  return (
    <Popover
      title={`Later: ${name}`}
      titled
      under={row}
      open={open}
      setOpen={setOpen}
      className="flex w-80 flex-col gap-2.5 p-3.5"
      trigger={
        <button
          type="button"
          {...save.props}
          onClick={(e) => {
            if (!save.online) e.preventDefault()
          }}
          aria-label={`Later: another day for ${name}`}
          className={ROW_BUTTON}
        >
          Later
        </button>
      }
    >
      <Days today={today} onPick={onPick} />
    </Popover>
  )
}

/** The same days from a phone's foot. */
export function LaterSheet({
  name,
  today,
  onPick,
  onClose,
}: {
  name: string
  today: string
  onPick: (day: string) => void
  onClose: () => void
}) {
  return (
    <BottomSheet title={`Later: ${name}`} onClose={onClose}>
      <div className="px-4 pt-1 pb-4">
        <Days today={today} onPick={onPick} />
      </div>
    </BottomSheet>
  )
}
