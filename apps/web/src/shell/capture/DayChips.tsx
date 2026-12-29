import { useState } from 'react'
import { BottomSheet } from '../../platform/ui/BottomSheet'
import { BUTTON, ICON_BUTTON } from '../../platform/ui/buttonStyles'
import { CloseIcon, FlagIcon, PLACE_ICON } from '../../platform/ui/icons'
import { weekdayDay } from '../../platform/time/dates'
import { DayMenu, type DayAndTime } from '../dates'
import { DayGrid, monthOf } from '../dates/grids'

const DATE = {
  planned: {
    name: 'Planned',
    means: 'The day you want to do it',
    Icon: PLACE_ICON.calendar,
    set: 'border-task bg-task-bg text-task-t',
  },
  due: {
    name: 'Due',
    means: 'The last day it can be done',
    Icon: FlagIcon,
    set: 'border-warn bg-warn-bg text-warn-t',
  },
}
type Which = keyof typeof DATE
type Dates = Record<Which, DayAndTime | null>

/**
 * A captured task's two dates, each always under its own name: dashed while there is none; set, by
 * hand or read from the line, the day and an × that takes it away.
 */
export function DayChips({
  dates,
  onChange,
  today,
  phone = false,
}: {
  dates: Dates
  onChange: (which: Which, next: DayAndTime | null) => void
  today: string
  phone?: boolean
}) {
  const [picking, setPicking] = useState<Which | null>(null)
  return (
    <>
      {(['planned', 'due'] as const).map((which) => {
        const { name, means, Icon, set } = DATE[which]
        const at = dates[which]
        const said = (
          <>
            <Icon size={phone ? 14 : 12} aria-hidden="true" className="shrink-0" />
            {name}
            {at && ` ${weekdayDay(at.day, today)}${at.time ? `, ${at.time}` : ''}`}
          </>
        )
        const look = `inline-flex items-center gap-1.5 rounded-control pl-2 font-medium whitespace-nowrap ${
          phone ? 'h-11 text-ui' : 'h-6.5 text-meta'
        } ${at ? 'pr-1' : 'pr-2'}`
        return (
          <span
            key={which}
            data-day-chip={which}
            className={`inline-flex items-center rounded-control border ${
              at ? set : 'border-dashed border-line-strong text-muted hover:text-ink'
            }`}
          >
            {phone ? (
              <button type="button" onClick={() => setPicking(which)} className={look}>
                {said}
              </button>
            ) : (
              <DayMenu
                name={name}
                means={means}
                chip={look}
                value={at?.day ?? null}
                // A time is a deadline's own once it was given one, in the line.
                {...(at?.time ? { time: at.time } : {})}
                today={today}
                onChange={(next) => onChange(which, next)}
              >
                {said}
              </DayMenu>
            )}
            {at && (
              <button
                type="button"
                aria-label={`Remove the ${name.toLowerCase()} day`}
                onClick={() => onChange(which, null)}
                className={`${ICON_BUTTON} ${phone ? 'h-11 w-8' : 'size-6'} text-current`}
              >
                <CloseIcon size={12} aria-hidden="true" />
              </button>
            )}
          </span>
        )
      })}
      {picking && (
        <DaySheet
          which={picking}
          value={dates[picking]}
          today={today}
          onPick={(next) => {
            onChange(picking, next)
            setPicking(null)
          }}
          onClose={() => setPicking(null)}
        />
      )}
    </>
  )
}

function DaySheet({
  which,
  value,
  today,
  onPick,
  onClose,
}: {
  which: Which
  value: DayAndTime | null
  today: string
  onPick: (next: DayAndTime | null) => void
  onClose: () => void
}) {
  const [month, setMonth] = useState(monthOf(value?.day ?? today))
  return (
    <BottomSheet title={DATE[which].name} about={DATE[which].means} onClose={onClose}>
      <div className="flex flex-col gap-3 px-3 pb-4">
        <DayGrid
          month={month}
          setMonth={setMonth}
          value={value?.day ?? null}
          today={today}
          onPick={(day) => onPick({ day, time: value?.time ?? null })}
        />
        {value && (
          <button type="button" onClick={() => onPick(null)} className={`${BUTTON.secondary} h-11`}>
            Clear
          </button>
        )}
      </div>
    </BottomSheet>
  )
}
