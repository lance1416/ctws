import { useRef, useState, type MouseEvent, type RefObject } from 'react'
import { useSaveGate } from '../../platform/http/online'
import { BUTTON, GATED, ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { PLACE_ICON } from '../../platform/ui/icons'
import { focusAfter } from '../../platform/ui/focusAfter'
import { Popover } from '../../platform/ui/Popover'
import { DayGrid, monthOf } from './grids'

/**
 * A calendar button that opens the shared month grid and gives the day pointed at: for a
 * row that offers a few named days and "another day" (Today's Overdue).
 */
export function DayPickButton({
  label,
  today,
  onPick,
  text,
  inBar = false,
  from,
  leaves,
}: {
  label: string
  today: string
  onPick: (day: string) => void
  /** The first day that can be picked. */
  from?: string
  /** The row a day picked takes off its list, and this button with it: the focus goes on from it. */
  leaves?: RefObject<HTMLElement | null>
  /** Words on the button in place of the calendar ("Later"), framed as a row's small action. */
  text?: string
  /** The words' button stands in a page's bar, and is the size of the buttons there. */
  inBar?: boolean
}) {
  const [open, setOpen] = useState(false)
  // Every day it gives is saved: offline it is greyed and says why.
  const save = useSaveGate()
  const [month, setMonth] = useState(monthOf(from ?? today))
  const next = useRef<(() => void) | null>(null)
  const button = {
    type: 'button',
    ...save.props,
    // Prevented, it does not open.
    onClick: (e: MouseEvent) => {
      if (!save.online) e.preventDefault()
    },
    'aria-label': label,
  } as const
  return (
    <Popover
      title={label}
      open={open}
      setOpen={setOpen}
      onClosed={() => {
        const go = next.current
        next.current = null
        go?.()
        return go !== null
      }}
      // The day the arrows go from.
      first='[data-cell][tabindex="0"]'
      className="w-80 p-2"
      trigger={
        text ? (
          <button
            {...button}
            className={`${inBar ? BUTTON.small : 'inline-flex h-7 items-center rounded-control border border-line-strong px-2.5 text-meta font-medium text-ink hover:bg-hover max-lg:tap'} ${GATED}`}
          >
            {text}
          </button>
        ) : (
          <button {...button} className={`${ICON_BUTTON} size-6.5 ${GATED}`}>
            <PLACE_ICON.calendar size={14} aria-hidden="true" />
          </button>
        )
      }
    >
      <DayGrid
        month={month}
        setMonth={setMonth}
        value={null}
        today={today}
        {...(from ? { from } : {})}
        onPick={(day) => {
          if (leaves) next.current = focusAfter(leaves.current)
          setOpen(false)
          onPick(day)
        }}
      />
    </Popover>
  )
}
