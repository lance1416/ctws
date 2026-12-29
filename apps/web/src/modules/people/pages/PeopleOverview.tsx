import { avatarInitials } from '@ctws/core'
import { useQuery } from '@tanstack/react-query'
import { useContext, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { EditCircles } from '../components/EditCircles'
import { isUnread } from '../../../platform/http/gone'
import { monthDay, weekdayOf } from '../../../platform/time/dates'
import { Avatar } from '../../../platform/ui/Avatar'
import { Block, BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import {
  CakeIcon,
  CirclesIcon,
  InTouchIcon,
  NewIcon,
  OutOfTouchIcon,
} from '../../../platform/ui/icons'
import { dayColumn } from '../../../platform/ui/columns'
import { PageHead } from '../../../platform/ui/PageHead'
import { AllInInspector } from '../../../shell/inspector'
import { NewContext } from '../../../shell/creates'
import { ModuleEmpty } from '../../../shell/layout'
import { useRegistry } from '../../../shell/registry'
import { birthdaysQuery, circlesQuery, peopleQuery } from '../api'
import { HOW, Mark, PEOPLE_LISTS, useTouchDay, useTouchRows } from '../components/TouchLists'

/** The birthday block's window. */
const SOON_DAYS = 30

/**
 * The People overview: whose birthday is coming, who you were in touch with lately and with whom it
 * has been a while, and the circles, each a way into the sidebar's list.
 */
export function PeopleOverview() {
  const people = useQuery(peopleQuery())
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'person')
  // Nobody yet: the badge, a line and New person, nothing else.
  if (people.isSuccess && people.data.length === 0) return <ModuleEmpty kind="person" />
  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex items-center gap-3">
        <div className="flex-1">
          <PageHead>People</PageHead>
        </div>
        {creator && (
          <button
            type="button"
            onClick={() => openNew(creator, { opens: true })}
            className={BUTTON.secondary}
          >
            <NewIcon size={16} aria-hidden="true" />
            New person
          </button>
        )}
      </div>
      {/* Side by side, a row's two blocks are as tall as each other. */}
      <div className="grid gap-3 lg:grid-cols-2">
        <Birthdays />
        <InTouch />
        <OutOfTouch />
        <Circles />
      </div>
    </div>
  )
}

/** One person on a row of a block: avatar, name, then what the block says of them. */
function PersonRow({
  id,
  name,
  initials,
  photo,
  strong = false,
  children,
}: {
  id: string
  name: string
  initials: string
  photo: string | null
  strong?: boolean
  children: ReactNode
}) {
  return (
    <li>
      <Link
        to={`/people/${id}`}
        className="grid min-h-10 grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-3 rounded-control px-3 hover:bg-hover max-lg:min-h-11 max-lg:gap-2"
      >
        <Avatar initials={initials} photo={photo} />
        <span title={name} className={`truncate text-ui text-ink ${strong ? 'font-medium' : ''}`}>
          {name}
        </span>
        <span className="flex items-center gap-3 max-lg:gap-2">{children}</span>
      </Link>
    </li>
  )
}

/** What stands in a block for rows not read yet, or that could not be. */
function Unread({
  failed,
  pending,
  what,
  onRetry,
}: {
  failed: boolean
  pending: boolean
  what: string
  onRetry: () => void
}) {
  if (failed) return <BlockFailed what={what} onRetry={onRetry} />
  return pending ? <SkeletonRows rows={2} /> : null
}

function Birthdays() {
  const birthdays = useQuery(birthdaysQuery())
  const all = [...(birthdays.data?.coming ?? []), ...(birthdays.data?.later ?? [])]
  const soon = all.filter((r) => r.inDays <= SOON_DAYS)
  return (
    <Block
      empty={birthdays.data && soon.length === 0 ? 'None' : null}
      title={`Birthdays in the next ${SOON_DAYS} days`}
      badge={{ icon: CakeIcon, tint: 'bg-person-bg text-person-t' }}
      count={birthdays.data && soon.length}
      actions={
        all.length > 0 && (
          <Link to="/people?list=birthdays" className={BUTTON.inline}>
            All {all.length}
          </Link>
        )
      }
    >
      <Unread
        failed={isUnread(birthdays)}
        pending={birthdays.isPending}
        what="birthdays"
        onRetry={() => void birthdays.refetch()}
      />
      <ul className="p-1.5 empty:hidden">
        {soon.slice(0, SHOWN).map((r) => (
          <PersonRow
            key={r.personId}
            id={r.personId}
            name={r.name}
            initials={r.initials}
            photo={r.avatarId}
            strong={r.inDays <= 7}
          >
            {/* Within the month, and how far off beside it: no year, so the name keeps its room. */}
            <span className="w-19 text-meta whitespace-nowrap text-muted">
              {weekdayOf(r.day, true)}, {monthDay(r.day)}
            </span>
            <span
              className={`w-9 text-right text-ui whitespace-nowrap tabular-nums ${
                r.inDays <= 7 ? 'font-medium text-person-t' : 'text-muted'
              }`}
            >
              {r.inDays === 0 ? 'Today' : `${r.inDays} d`}
            </span>
          </PersonRow>
        ))}
      </ul>
    </Block>
  )
}

/** A block's rows before its "All N", which opens the rest in the inspector. */
const SHOWN = 5

/** A block's "All N", a row at its foot. */
const ALL_ROW =
  'flex h-9 max-lg:h-11 w-full items-center border-t border-line px-3 text-ui text-muted hover:bg-hover hover:text-ink'

function InTouch() {
  const { rows, pending, failed, retry } = useTouchRows('recent')
  const day = useTouchDay()
  const width = dayColumn(
    rows.slice(0, SHOWN).map((t) => day.near(t.at)),
    4,
  )
  return (
    <Block
      empty={!pending && !failed && rows.length === 0 ? 'None' : null}
      title="Recently in touch"
      badge={{ icon: InTouchIcon, tint: 'bg-hover text-muted' }}
    >
      <Unread failed={failed} pending={pending} what="people" onRetry={retry} />
      <ul className="p-1.5 empty:hidden">
        {rows.slice(0, SHOWN).map((t) => (
          <PersonRow
            key={t.personId}
            id={t.personId}
            name={t.person.name}
            initials={avatarInitials(t.person)}
            photo={t.person.avatarId}
            strong
          >
            <Mark {...HOW[t.kind]} />
            <span
              style={width}
              className="text-right font-mono text-meta whitespace-nowrap text-muted"
            >
              {day.near(t.at)}
            </span>
          </PersonRow>
        ))}
      </ul>
      {rows.length > SHOWN && (
        <AllInInspector list={PEOPLE_LISTS.inTouch} count={rows.length} className={ALL_ROW} />
      )}
    </Block>
  )
}

function OutOfTouch() {
  const { rows, pending, failed, retry } = useTouchRows('quiet')
  const day = useTouchDay()
  return (
    <Block
      empty={!pending && !failed && rows.length === 0 ? 'None' : null}
      title="Not in touch for a while"
      badge={{ icon: OutOfTouchIcon, tint: 'bg-hover text-muted' }}
    >
      <Unread failed={failed} pending={pending} what="people" onRetry={retry} />
      <ul className="p-1.5 empty:hidden">
        {rows.slice(0, SHOWN).map((t) => (
          <PersonRow
            key={t.personId}
            id={t.personId}
            name={t.person.name}
            initials={avatarInitials(t.person)}
            photo={t.person.avatarId}
          >
            <span className="text-meta text-muted">{day.since(t.at)}</span>
          </PersonRow>
        ))}
      </ul>
      {rows.length > SHOWN && (
        <AllInInspector list={PEOPLE_LISTS.quiet} count={rows.length} className={ALL_ROW} />
      )}
    </Block>
  )
}

function Circles() {
  const circles = useQuery(circlesQuery())
  // Edit opens the list beside the page, to reorder, rename, add and delete.
  const [editing, setEditing] = useState(false)
  return (
    <>
      <Block
        empty={circles.data?.length === 0 ? 'None yet' : null}
        title="Circles"
        badge={{ icon: CirclesIcon, tint: 'bg-hover text-muted' }}
        actions={
          <button
            type="button"
            onClick={() => setEditing(true)}
            className={`${BUTTON.quiet} h-7 px-2.5 text-meta`}
          >
            Edit
          </button>
        }
      >
        <Unread
          failed={isUnread(circles)}
          pending={circles.isPending}
          what="circles"
          onRetry={() => void circles.refetch()}
        />
        <div className="flex flex-wrap gap-2 p-3.5 empty:hidden">
          {(circles.data ?? []).map((c) => (
            <Link
              key={c.id}
              to={`/people?circle=${c.id}`}
              title={c.name}
              className="inline-flex h-6.5 max-w-full items-center gap-1.5 rounded-control bg-hover px-2.5 text-ui text-ink hover:bg-select max-lg:tap"
            >
              <span className="truncate">{c.name}</span>
              <span className="shrink-0 text-meta text-muted tabular-nums">{c.count}</span>
            </Link>
          ))}
        </div>
      </Block>
      {editing && circles.data && (
        <EditCircles circles={circles.data} onClose={() => setEditing(false)} />
      )}
    </>
  )
}
