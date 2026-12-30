import { readingIsFinished, type ReadingItemResponse } from '@ctws/contracts'
import { Link } from 'react-router-dom'
import { KIND_ICON, WebAddressIcon } from '../../../platform/ui/icons'
import { OneLine } from '../../../platform/ui/OneLine'
import { usePhone } from '../../../platform/ui/phone'
import { shortDay } from '../../../platform/time/dates'
import { DUE_TEXT, dueTone } from '../../../platform/time/dueTone'
import { useAccountToday, useDayOf } from '../../../shell/auth'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { byline, nameBesideSite } from '../logic/item'

/** Where the table is narrow the project goes first, then who recommended it. */
const WIDE = '@max-[840px]/table:hidden'
const MIDDLE = '@max-[660px]/table:hidden'

export const READING_COLS =
  'grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_6rem_6rem] @min-[660px]/table:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.8fr)_6rem_6rem] @min-[840px]/table:grid-cols-[minmax(0,1.5fr)_minmax(0,1fr)_minmax(0,0.8fr)_minmax(0,0.7fr)_6rem_6rem]'
export const READING_HEADS = [
  ['Title'],
  ['Author or site'],
  ['Recommended by', MIDDLE],
  ['Project', WIDE],
  ['Finish by'],
  ['Added'],
] as const

const DAY = 'font-mono text-meta whitespace-nowrap tabular-nums'
/** A name inside a row, above the row's own link. */
const NAMED = 'relative min-w-0 truncate text-ink hover:underline'

/** Each item a row; a card on a phone. */
export function ReadingRows({ rows }: { rows: readonly ReadingItemResponse[] }) {
  const phone = usePhone()
  const Row = phone ? ReadingCard : ReadingLine
  return rows.map((item) => <Row key={item.id} item={item} />)
}

/** The day it is to be finished by, in the colour of every due day while it is still to read. */
function useFinishBy({ planOn, status }: ReadingItemResponse) {
  const today = useAccountToday()
  const tone = planOn === null ? 'quiet' : dueTone(planOn, today, readingIsFinished(status))
  return { day: planOn && shortDay(planOn, today), tone: DUE_TEXT[tone] }
}

function KindMark({ kind }: Pick<ReadingItemResponse, 'kind'>) {
  const Icon = kind === 'book' ? KIND_ICON.reading : WebAddressIcon
  return (
    <span className="shrink-0 text-reading">
      <Icon size={16} aria-hidden="true" />
      <span className="sr-only">{kind === 'book' ? 'Book' : 'Link'}</span>
    </span>
  )
}

function ReadingLine({ item }: { item: ReadingItemResponse }) {
  const dayOf = useDayOf()
  const finish = useFinishBy(item)
  const project = useEveryProject().data?.find((p) => p.id === item.projectId)
  return (
    <div
      role="row"
      data-reading={item.id}
      className={`relative grid min-h-10 items-center gap-x-3 border-b border-line px-3 last:border-b-0 hover:bg-hover ${READING_COLS}`}
    >
      <span role="rowheader" className="flex min-w-0 items-center gap-2.5">
        <KindMark kind={item.kind} />
        {/* The whole row opens the item; a person and a project, above it, themselves. */}
        <Link
          to={`/reading/${item.id}`}
          className="min-w-0 truncate text-ui font-medium text-ink after:absolute after:inset-0 after:content-['']"
        >
          {nameBesideSite(item)}
        </Link>
      </span>
      <span role="cell" className="flex min-w-0">
        <OneLine className="text-ui text-muted">{byline(item) ?? ''}</OneLine>
      </span>
      <span role="cell" className={`flex min-w-0 text-ui ${MIDDLE}`}>
        {item.recommendedBy?.deleted && (
          <span title="Deleted" className="truncate text-muted">
            {item.recommendedBy.name}
          </span>
        )}
        {item.recommendedBy && !item.recommendedBy.deleted && (
          <Link to={`/people/${item.recommendedBy.id}`} className={NAMED}>
            {item.recommendedBy.name}
          </Link>
        )}
      </span>
      <span role="cell" className={`flex min-w-0 items-center gap-2 text-ui ${WIDE}`}>
        {project && (
          <>
            <ProjectSquare project={project} />
            <Link to={`/projects/${project.id}`} className={NAMED}>
              {project.name}
            </Link>
          </>
        )}
      </span>
      <span role="cell" className={`${DAY} ${finish.tone}`}>
        {finish.day}
      </span>
      <span role="cell" className={`${DAY} text-muted`}>
        {dayOf(item.createdAt)}
      </span>
    </div>
  )
}

/** A phone's card: what it is, who wrote it or where it lives under it, and the day to finish it, else when it was added. */
function ReadingCard({ item }: { item: ReadingItemResponse }) {
  const dayOf = useDayOf()
  const finish = useFinishBy(item)
  const by = byline(item)
  return (
    <li data-reading={item.id} className="border-b border-line last:border-b-0">
      <Link to={`/reading/${item.id}`} className="flex min-h-15 items-center gap-3 px-3 py-2">
        <KindMark kind={item.kind} />
        <span className="flex min-w-0 flex-1 flex-col">
          <OneLine className="text-row-head text-ink">{nameBesideSite(item)}</OneLine>
          {by && <OneLine className="text-meta text-muted">{by}</OneLine>}
        </span>
        {finish.day ? (
          <span className={`${DAY} ${finish.tone}`}>Finish by {finish.day}</span>
        ) : (
          <span className={`${DAY} text-muted`}>{dayOf(item.createdAt)}</span>
        )}
      </Link>
    </li>
  )
}
