import { useQuery } from '@tanstack/react-query'
import { KIND_ICON } from '../../../platform/ui/icons'
import { KIND_TEXT } from '../../../platform/ui/kinds'
import { DayThing, DayThings } from '../../../shell/review'
import { finishedReadingQuery } from '../api'
import { READING_ID } from '../logic/id'
import { readingLabel } from '../logic/item'

/** What a day finished reading, each opening its page. */
export function FinishedThatDay({ day }: { day: string }) {
  const finished = useQuery(finishedReadingQuery(day))
  return (
    <DayThings what="reading" query={finished}>
      {finished.data?.map((r) => (
        <DayThing
          key={r.id}
          to={`/${READING_ID}/${r.id}`}
          lead={<KIND_ICON.reading size={14} aria-hidden="true" className={KIND_TEXT.reading} />}
          title={readingLabel(r)}
        />
      ))}
    </DayThings>
  )
}
