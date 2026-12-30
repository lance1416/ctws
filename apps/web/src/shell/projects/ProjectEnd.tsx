import { useId } from 'react'
import type { ValueInPlace } from '../../platform/forms/useValueInPlace'
import { weekdayDay } from '../../platform/time/dates'
import { DUE_VALUE } from '../../platform/time/dueTone'
import { OFFER } from '../../platform/ui/buttonStyles'
import { EditIcon, NewIcon, PLACE_ICON } from '../../platform/ui/icons'
import { NotSaved } from '../../platform/ui/NotSaved'
import { useAccountToday } from '../auth'
import { DayMenu } from '../dates'
import { Saving } from '../thing'
import { endWords } from './endWords'

/** A value of the head reads as text; a press changes it, as it does the name and the purpose. */
const VALUE =
  '-mx-1.5 flex min-h-8 max-w-[calc(100%+0.75rem)] flex-wrap items-center gap-x-2 rounded-control px-1.5 text-left text-ui text-ink hover:bg-hover aria-expanded:bg-hover max-lg:tap'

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
    <div data-project-end className="flex max-w-full shrink-0 flex-wrap items-center gap-x-2">
      <DayMenu
        name="End date"
        value={value.shown}
        today={today}
        chip={end ? VALUE : OFFER}
        onChange={(next) => value.save(next?.day ?? null)}
      >
        {end ? (
          <>
            <span className="sr-only">End date: </span>
            <PLACE_ICON.calendar size={14} aria-hidden="true" className="shrink-0 text-muted" />
            <span className={`whitespace-nowrap ${DUE_VALUE[end.tone]}`}>{end.says}</span>
            {end.left && <span className="whitespace-nowrap text-muted">{end.left}</span>}
            <EditIcon size={14} aria-hidden="true" className="shrink-0 text-muted" />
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
