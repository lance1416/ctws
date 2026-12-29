import { useId } from 'react'
import type { ValueInPlace } from '../../platform/forms/useValueInPlace'
import { weekdayDay } from '../../platform/time/dates'
import { OFFER } from '../../platform/ui/buttonStyles'
import { NewIcon, PLACE_ICON } from '../../platform/ui/icons'
import { NotSaved } from '../../platform/ui/NotSaved'
import { useAccountToday } from '../auth'
import { DayMenu } from '../dates'
import { Saving } from '../thing'
import { endWords } from './endWords'

/** The day a project should end by, and how long that is; a press changes it. */
export function ProjectEnd({
  value,
  archived,
}: {
  value: ValueInPlace<string | null>
  archived: boolean
}) {
  const why = useId()
  const today = useAccountToday()
  const end = value.shown && endWords(value.shown, today, archived)
  return (
    <div data-project-end className="flex min-w-0 flex-wrap items-center gap-x-2">
      <DayMenu
        name="End date"
        value={value.shown}
        today={today}
        {...(!end && { chip: OFFER })}
        onChange={(next) => value.save(next?.day ?? null)}
      >
        {end ? (
          <>
            <PLACE_ICON.calendar size={14} aria-hidden="true" className="shrink-0 text-muted" />
            <span className={end.late ? 'text-stop-t' : ''}>{end.says}</span>
            {end.left && <span className="text-muted">{end.left}</span>}
          </>
        ) : (
          <>
            <span className="sr-only">End date: </span>
            <NewIcon size={12} aria-hidden="true" />
            Add an end date
          </>
        )}
      </DayMenu>
      <Saving shown={value.saving} />
      {value.notSaved && (
        <NotSaved
          id={why}
          label="End date"
          {...value.notSaved}
          words={dayWords(value.notSaved.words, today)}
        />
      )}
    </div>
  )
}

export const dayWords = (day: string | null, today: string) =>
  day ? weekdayDay(day, today) : 'no end date'
