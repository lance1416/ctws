import { useEffect, useRef, useState } from 'react'
import { useSaveGate } from '../../platform/http/online'
import { GATED, ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { PLACE_ICON } from '../../platform/ui/icons'
import { LAYER } from '../../platform/ui/layers'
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
  from,
}: {
  label: string
  today: string
  onPick: (day: string) => void
  /** The first day that can be picked. */
  from?: string
  /** Words on the button in place of the calendar ("Later"), framed as a row's small action. */
  text?: string
}) {
  const [open, setOpen] = useState(false)
  // Every day it gives is saved: offline it is greyed and says why.
  const save = useSaveGate()
  const [month, setMonth] = useState(monthOf(today))
  const box = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false)
    }
    document.addEventListener('mousedown', onDown)
    return () => document.removeEventListener('mousedown', onDown)
  }, [open])
  return (
    <div
      ref={box}
      className="relative"
      onKeyDown={(e) => {
        if (e.key === 'Escape' && open) {
          e.preventDefault()
          e.stopPropagation()
          setOpen(false)
        }
      }}
    >
      {text ? (
        <button
          type="button"
          onClick={save.gate(() => setOpen(!open))}
          {...save.props}
          aria-label={label}
          aria-expanded={open}
          className={`inline-flex h-7 items-center rounded-control border border-line-strong px-2.5 text-meta font-medium text-ink hover:bg-hover max-lg:tap ${GATED}`}
        >
          {text}
        </button>
      ) : (
        <button
          type="button"
          onClick={save.gate(() => setOpen(!open))}
          {...save.props}
          aria-label={label}
          aria-expanded={open}
          className={`${ICON_BUTTON} size-6.5 ${GATED}`}
        >
          <PLACE_ICON.calendar size={14} aria-hidden="true" />
        </button>
      )}
      {open && (
        <div
          className={`absolute top-full right-0 ${LAYER.menu} mt-1.5 w-80 rounded-container bg-float p-2 shadow-float`}
        >
          <DayGrid
            month={month}
            setMonth={setMonth}
            value={null}
            today={today}
            {...(from ? { from } : {})}
            onPick={(day) => {
              setOpen(false)
              onPick(day)
            }}
          />
        </div>
      )}
    </div>
  )
}
