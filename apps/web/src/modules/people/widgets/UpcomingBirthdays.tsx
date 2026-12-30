import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { monthDay, weekdayDay, weekdayOf } from '../../../platform/time/dates'
import { Avatar } from '../../../platform/ui/Avatar'
import { AllOfThem } from '../../../platform/ui/AllOfThem'
import { Block, BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { CakeIcon } from '../../../platform/ui/icons'
import { useRowsThatFit } from '../../../shell/workbench'
import { birthdaysQuery } from '../api'
import { PEOPLE_ID } from '../logic/id'

/** A row: two lines and its gap. */
const ROW_PX = 44

/** This near, a birthday needs no year. */
const SOON_DAYS = 30

/** The next birthdays on the workbench, as many as the place holds. */
export function UpcomingBirthdays() {
  const view = useQuery(birthdaysQuery())
  const [list, fits] = useRowsThatFit(ROW_PX, 5, 0, true)
  const rows = [...(view.data?.coming ?? []), ...(view.data?.later ?? [])]
  const today = view.data?.today ?? ''
  return (
    <Block
      badge={{ icon: CakeIcon, tint: 'bg-person-bg text-person' }}
      title="Birthdays"
      empty={
        view.data !== undefined && rows.length === 0
          ? 'No birthdays yet. They come from the pages of people.'
          : null
      }
      actions={
        rows.length > fits && <AllOfThem to={`/${PEOPLE_ID}?sort=birthday`} count={rows.length} />
      }
      keepsSize
    >
      {isUnread(view) ? (
        <BlockFailed what="birthdays" onRetry={() => void view.refetch()} />
      ) : view.data === undefined ? (
        <SkeletonRows rows={3} />
      ) : (
        <ul ref={list} className="flex min-h-0 flex-1 flex-col overflow-hidden p-1.5">
          {rows.slice(0, fits).map((b, i) => (
            <li key={b.personId}>
              <Link
                to={`/${PEOPLE_ID}/${b.personId}`}
                data-birthday={b.personId}
                className="grid h-11 grid-cols-[24px_minmax(0,1fr)_56px] items-center gap-x-2.5 rounded-control px-3 hover:bg-hover"
              >
                <Avatar initials={b.initials} photo={b.avatarId} />
                <span className="flex min-w-0 flex-col">
                  <span className={`truncate text-ui text-ink ${i === 0 ? 'font-medium' : ''}`}>
                    {b.name}
                  </span>
                  <span className="text-meta text-muted">
                    {b.inDays <= SOON_DAYS
                      ? `${weekdayOf(b.day, true)}, ${monthDay(b.day)}`
                      : weekdayDay(b.day, today)}
                  </span>
                </span>
                <span
                  className={`justify-self-end text-ui tabular-nums ${i === 0 ? 'font-medium text-ink' : 'text-muted'}`}
                >
                  {b.inDays === 0 ? 'Today' : `${b.inDays} d`}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Block>
  )
}
