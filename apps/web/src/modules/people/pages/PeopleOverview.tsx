import type { PersonListRow } from '@ctws/contracts'
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { useContext, useState } from 'react'
import { Link } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { monthDay, weekdayOf } from '../../../platform/time/dates'
import { LINK } from '../../../platform/ui/buttonStyles'
import { Avatar } from '../../../platform/ui/Avatar'
import { BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import {
  CakeIcon,
  CirclesIcon,
  EditIcon,
  InTouchIcon,
  OutOfTouchIcon,
} from '../../../platform/ui/icons'
import { MENU_ITEM } from '../../../platform/ui/menuSurface'
import { OneLine } from '../../../platform/ui/OneLine'
import { usePhone } from '../../../platform/ui/phone'
import { NewContext } from '../../../shell/creates'
import { ModuleEmpty } from '../../../shell/layout'
import {
  AreaPage,
  FilterChip,
  FilterChoices,
  FilterPop,
  inGroups,
  ListGroup,
  ListTable,
  MoreRows,
  moreOf,
  noneWords,
  NoneFound,
  SortMenu,
  useAddress,
  useListText,
} from '../../../shell/lists'
import { useRegistry } from '../../../shell/registry'
import { circlesQuery, peopleRowsQuery } from '../api'
import { EditCircles } from '../components/EditCircles'
import { TouchMark, useTouchDay } from '../components/TouchMark'
import { isFiltered, listedOf, PEOPLE_SORTS, rowsQuery, sortOf } from '../logic/listed'

/** Within this many days a birthday says its weekday. */
const NEAR_DAYS = 30

const COLS =
  'grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_9.5rem_7rem] @max-[720px]/table:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_9.5rem]'
/** A column only a table of 720 has room for. */
const WIDE = '@max-[720px]/table:hidden'

/**
 * The People overview: everyone, A to Z, with where they are, when you were last in touch and
 * their birthday. Being in touch, a birthday near and a circle are filters over it.
 */
export function PeopleOverview() {
  const [params, change] = useAddress()
  const text = useListText()
  const listed = listedOf(params)
  const sort = sortOf(listed)
  const people = useInfiniteQuery(peopleRowsQuery(rowsQuery(listed, text.text)))
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'person')

  const first = people.data?.pages[0]
  if (first?.all === 0) return <ModuleEmpty kind="person" />

  const clear = () => change({ q: null, touch: null, birthday: null, circle: null })
  const touch = (which: 'recent' | 'quiet') =>
    change({ touch: listed.touch === which ? null : which })
  const filtered = isFiltered(listed)
  const rows = people.data?.pages.flatMap((p) => p.people) ?? []
  const groups =
    sort === 'name'
      ? inGroups(rows, (p) => (/^[A-Z]$/.test(p.sortKey) ? p.sortKey : '#'))
      : [{ head: undefined, rows }]
  return (
    <AreaPage
      title="People"
      total={first?.all}
      words={['person', 'people']}
      action={creator && { label: 'New person', onPress: () => openNew(creator, { opens: true }) }}
      search={{ label: 'Find a person', ...text }}
      filters={
        <>
          <FilterChip
            icon={InTouchIcon}
            count={first?.counts.recent}
            on={listed.touch === 'recent'}
            onToggle={() => touch('recent')}
          >
            In touch, last 30 days
          </FilterChip>
          <FilterChip
            icon={OutOfTouchIcon}
            count={first?.counts.quiet}
            on={listed.touch === 'quiet'}
            onToggle={() => touch('quiet')}
          >
            Not in touch for 90 days
          </FilterChip>
          <FilterChip
            icon={CakeIcon}
            count={first?.counts.birthday}
            on={listed.soon}
            onToggle={() => change({ birthday: listed.soon ? null : 'soon' })}
          >
            Birthday in 30 days
          </FilterChip>
          <CircleFilter circle={listed.circle} onPick={(circle) => change({ circle })} />
        </>
      }
      sort={
        <SortMenu
          current={sort}
          choices={PEOPLE_SORTS}
          onPick={(id) => change({ sort: id === sortOf({ ...listed, picked: null }) ? null : id })}
        />
      }
      narrowed={
        filtered || text.text !== ''
          ? { shown: people.isPlaceholderData ? undefined : first?.total, onClear: clear }
          : null
      }
    >
      <ListTable
        label="People"
        cols={COLS}
        heads={[['Name'], ['Organisation'], ['Last in touch'], ['Birthday', WIDE]]}
        rows={
          !isUnread(people) &&
          rows.length > 0 &&
          groups.map((g) => (
            <ListGroup key={g.head ?? ''} head={g.head}>
              <PersonRows
                rows={g.rows}
                narrowing={listed.circle}
                byBirthday={sort === 'birthday'}
              />
            </ListGroup>
          ))
        }
      >
        {isUnread(people) ? (
          <BlockFailed what="people" onRetry={() => void people.refetch()} />
        ) : people.isPending ? (
          <SkeletonRows />
        ) : rows.length === 0 ? (
          <NoneFound onClear={clear}>{noneWords('person', text.text, filtered)}</NoneFound>
        ) : (
          <MoreRows {...moreOf(people, rows.length)} />
        )}
      </ListTable>
    </AreaPage>
  )
}

/** The circle to narrow to, and the way to change the circles themselves. */
function CircleFilter({
  circle,
  onPick,
}: {
  circle: string | null
  onPick: (id: string | null) => void
}) {
  const circles = useQuery(circlesQuery())
  const [editing, setEditing] = useState(false)
  const picked = circles.data?.find((c) => c.id === circle)
  return (
    <>
      <FilterPop
        icon={CirclesIcon}
        name="Circle"
        value={circle === null ? null : (picked?.name ?? 'A circle')}
        onRemove={() => onPick(null)}
      >
        {(close) => (
          <>
            {circles.data && circles.data.length > 0 && (
              <FilterChoices
                current={circle}
                choices={circles.data.map((c) => ({
                  value: c.id as string,
                  label: c.name,
                  count: c.count,
                }))}
                onPick={(id) => {
                  onPick(id)
                  close()
                }}
              />
            )}
            {isUnread(circles) && (
              <BlockFailed what="circles" onRetry={() => void circles.refetch()} />
            )}
            <div className="border-t border-line p-1 first:border-t-0">
              <button
                type="button"
                disabled={!circles.data}
                onClick={() => {
                  close()
                  setEditing(true)
                }}
                className={`${MENU_ITEM} w-full hover:bg-hover`}
              >
                <EditIcon size={14} aria-hidden="true" className="text-muted" />
                Edit circles
              </button>
            </div>
          </>
        )}
      </FilterPop>
      {editing && circles.data && (
        <EditCircles circles={circles.data} onClose={() => setEditing(false)} />
      )}
    </>
  )
}

function PersonRows({
  rows,
  narrowing,
  byBirthday,
}: {
  rows: readonly PersonListRow[]
  /** The circle in force: the person's page keeps its sidebar narrowed to it. */
  narrowing: string | null
  /** A phone's card has room for one day: the birthday, in a list by birthday. */
  byBirthday: boolean
}) {
  const phone = usePhone()
  const day = useTouchDay()
  const Row = phone ? PersonCard : PersonLine
  return rows.map((p) => (
    <Row
      key={p.id}
      person={p}
      to={`/people/${p.id}${narrowing ? `?${new URLSearchParams({ circle: narrowing })}` : ''}`}
      touched={p.lastTouch && day(p.lastTouch.at)}
      byBirthday={byBirthday}
    />
  ))
}

type RowProps = {
  person: PersonListRow
  to: string
  /** The day you were last in touch, in words. */
  touched: string | null
  byBirthday: boolean
}

const DAY = 'font-mono text-meta whitespace-nowrap text-muted tabular-nums'

function PersonLine({ person: p, to, touched }: RowProps) {
  return (
    <div
      role="row"
      data-person={p.id}
      className={`relative grid min-h-10 items-center gap-x-3 border-b border-line px-3 last:border-b-0 hover:bg-hover ${COLS}`}
    >
      {/* The whole row opens the person; the organisation, above it, itself. */}
      <span role="rowheader" className="flex min-w-0">
        <Link
          to={to}
          className="flex w-full min-w-0 items-center gap-2.5 text-ui font-medium text-ink after:absolute after:inset-0 after:content-['']"
        >
          <Avatar initials={p.initials} photo={p.avatarId} />
          <OneLine>{p.name}</OneLine>
        </Link>
      </span>
      <span role="cell" className="flex min-w-0 items-baseline gap-2 text-ui">
        {p.organisationName !== null &&
          (p.organisationId ? (
            <Link
              to={`/organisations/${p.organisationId}`}
              className={`relative min-w-0 truncate ${LINK}`}
            >
              {p.organisationName}
            </Link>
          ) : (
            <span className="min-w-0 truncate text-ink">{p.organisationName}</span>
          ))}
        {p.title && <span className="min-w-0 truncate text-muted">{p.title}</span>}
      </span>
      <span role="cell" className="flex items-center gap-2.5">
        {p.lastTouch && (
          <>
            <TouchMark kind={p.lastTouch.kind} />
            <span className={DAY}>{touched}</span>
          </>
        )}
      </span>
      <span role="cell" className={`text-ui whitespace-nowrap text-ink ${WIDE}`}>
        {p.birthday && <BirthdayDay {...p.birthday} />}
      </span>
    </div>
  )
}

/** A near one with its weekday; one further off by its date alone. */
function BirthdayDay({ day, inDays }: { day: string; inDays: number }) {
  if (inDays === 0) return 'Today'
  if (inDays > NEAR_DAYS) return <span className="text-muted">{monthDay(day)}</span>
  return `${weekdayOf(day, true)}, ${monthDay(day)}`
}

/** A phone's card: who, where they are under it, and when you were last in touch or their birthday. */
function PersonCard({ person: p, to, touched, byBirthday }: RowProps) {
  return (
    <li data-person={p.id} className="border-b border-line last:border-b-0">
      <Link to={to} className="flex min-h-15 items-center gap-3 px-3 py-2">
        <Avatar initials={p.initials} photo={p.avatarId} size={32} />
        <span className="flex min-w-0 flex-1 flex-col">
          <OneLine className="text-row-head text-ink">{p.name}</OneLine>
          {p.organisationName && (
            <OneLine className="text-meta text-muted">{p.organisationName}</OneLine>
          )}
        </span>
        {byBirthday && p.birthday && (
          <span className="text-meta whitespace-nowrap text-ink">
            <BirthdayDay {...p.birthday} />
          </span>
        )}
        {!byBirthday && p.lastTouch && touched && (
          <span className="flex items-center gap-1.5">
            <TouchMark kind={p.lastTouch.kind} />
            <span className={DAY}>{touched}</span>
          </span>
        )}
      </Link>
    </li>
  )
}
