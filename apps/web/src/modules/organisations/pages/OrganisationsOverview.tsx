import type { LastContact, OrganisationResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useContext } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { shortDay, ymd } from '../../../platform/time/dates'
import { Block, BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { InTouchIcon, NewIcon, ReceivedIcon, SentIcon } from '../../../platform/ui/icons'
import { PageHead } from '../../../platform/ui/PageHead'
import { TABLE_HEAD } from '../../../platform/ui/tableHead'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { NewContext } from '../../../shell/creates'
import { ModuleEmpty } from '../../../shell/layout'
import { useRegistry } from '../../../shell/registry'
import { lastContactsQuery, organisationsQuery, overviewQuery } from '../api'
import { ofType } from '../components/OrganisationsSidebar'
import { OrganisationMark } from '../components/OrganisationMark'
import { ProjectNamed, StageOf } from '../components/Standing'
import { isTouched, narrowed, overviewHref } from '../logic/overviewHref'
import { peopleNow } from '../logic/peopleNow'
import { byFile, OTHER, pluralType, typeInSentence } from '../logic/types'

const typeName = (type: string) => (type === OTHER ? OTHER : pluralType(type))

/**
 * The organisations overview: every one, A to Z, where it stands in its project, when you were last
 * in touch and how many people are there. A type narrows it, and so does being in touch lately.
 */
export function OrganisationsOverview() {
  const organisations = useQuery(organisationsQuery())
  const overview = useQuery(overviewQuery())
  const last = useQuery(lastContactsQuery())
  const navigate = useNavigate()
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'organisation')
  const [params] = useSearchParams()
  const type = params.get('type')
  const touched = isTouched(params)
  const contacts = last.data && new Map(last.data.map((c) => [c.organisationId as string, c]))
  /** How many of a type were in touch, once it can be said. */
  const touchedOf = (type: string | null) =>
    contacts &&
    organisations.data?.filter((o) => ofType(o, type) && contacts.get(o.id)?.recent).length
  const touchedCount = touchedOf(type)
  if (organisations.isSuccess && organisations.data.length === 0)
    return <ModuleEmpty kind="organisation" />
  const types = [
    ...(overview.data?.types ?? []),
    ...(overview.data?.untyped ? [{ type: OTHER, count: overview.data.untyped }] : []),
  ]
  return (
    <div className="flex flex-col gap-3.5">
      {/* On the narrowest phone the button does not fit beside the title: it goes under it. */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex-1">
          <PageHead>Organisations</PageHead>
        </div>
        {creator && (
          <button
            type="button"
            onClick={() => openNew(creator, { opens: true })}
            className={BUTTON.secondary}
          >
            <NewIcon size={16} aria-hidden="true" />
            New organisation
          </button>
        )}
      </div>
      {/* A type is one of several, being in touch a filter over any of them: it stands apart. Each
          says how many rows pressing it would give, the other filter left as it is. */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 max-lg:gap-y-4">
        {overview.data && (
          <div role="group" aria-label="Type" className="flex flex-wrap gap-1.5 max-lg:gap-y-4">
            <Chip
              to={overviewHref(null, touched)}
              on={type === null}
              count={touched ? touchedOf(null) : overview.data.total}
            >
              All
            </Chip>
            {types.map((t) => (
              <Chip
                key={t.type}
                to={overviewHref(t.type, touched)}
                on={type === t.type}
                count={touched ? touchedOf(t.type) : t.count}
              >
                {typeName(t.type)}
              </Chip>
            ))}
          </div>
        )}
        <button
          type="button"
          aria-pressed={touched}
          onClick={() => void navigate(overviewHref(type, !touched))}
          className={`inline-flex h-6 items-center gap-1.5 rounded-control border border-line-strong px-2 text-meta font-medium whitespace-nowrap max-lg:h-7 max-lg:tap ${
            touched ? 'bg-panel text-ink' : 'border-dashed text-muted hover:bg-hover hover:text-ink'
          }`}
        >
          <InTouchIcon size={12} aria-hidden="true" />
          In touch, last 30 days
          {touchedCount !== undefined && (
            <span className="font-normal text-muted tabular-nums">{touchedCount}</span>
          )}
        </button>
      </div>
      <List
        type={type}
        touched={touched}
        contacts={contacts}
        onClear={() => void navigate(overviewHref(null, false))}
      />
    </div>
  )
}

function Chip({
  to,
  on,
  count,
  children,
}: {
  to: string
  on: boolean
  count: number | undefined
  children: string
}) {
  return (
    <Link
      to={to}
      aria-current={on ? 'true' : undefined}
      className={`inline-flex h-6 items-center gap-1.5 rounded-control px-2 text-meta font-medium max-lg:h-7 max-lg:tap ${
        on ? 'bg-select text-ink' : 'bg-hover text-muted hover:text-ink'
      }`}
    >
      {children}
      {count !== undefined && <span className="font-normal text-muted tabular-nums">{count}</span>}
    </Link>
  )
}

/**
 * The table's columns; on a phone a card's two. With a pane open beside the page the table has less
 * room, and gives up the stage.
 */
/** On a phone the project keeps 56 beside the 36 the lines stand in: its square and some letters. */
const COLS =
  'grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_7.5rem_4rem] max-lg:grid-cols-[minmax(5.75rem,1fr)_minmax(0,auto)] lg:@max-[720px]/table:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_7.5rem_4rem]'
const STAGE = 'lg:@max-[720px]/table:hidden'

/** The organisations, A to Z: every one, or those in touch lately, of the type picked. */
function List({
  type,
  touched,
  contacts,
  onClear,
}: {
  type: string | null
  /** Only those in touch in the last 30 days. */
  touched: boolean
  /** Each one's last, at any age. */
  contacts: ReadonlyMap<string, LastContact> | undefined
  onClear: () => void
}) {
  const organisations = useQuery(organisationsQuery())
  const last = useQuery(lastContactsQuery())
  const rows = (organisations.data ?? [])
    .filter((o) => ofType(o, type) && (!touched || contacts?.get(o.id)?.recent))
    .sort(byFile)
  const loaded = organisations.data !== undefined && (!touched || contacts !== undefined)
  return (
    <Block
      className="@container/table"
      kind="organisation"
      title="Organisations"
      count={loaded ? rows.length : undefined}
    >
      {organisations.isLoadingError ? (
        <BlockFailed what="organisations" onRetry={() => void organisations.refetch()} />
      ) : (
        <>
          {/* Without it no row can say when: the list shows, and says what it lacks. */}
          {last.isLoadingError && (
            <BlockFailed what="last contacts" onRetry={() => void last.refetch()} />
          )}
          {!loaded ? (
            !last.isLoadingError && <SkeletonRows />
          ) : rows.length === 0 ? (
            <div className="flex flex-col items-start gap-3 px-4 py-4">
              <p className="text-ui text-ink">
                No {typeInSentence(type)}
                {touched && ' in touch in the last 30 days'}.
              </p>
              <button type="button" onClick={onClear} className={BUTTON.secondary}>
                Clear filters
              </button>
            </div>
          ) : (
            <>
              {/* A phone's cards have no columns to name. */}
              <div
                aria-hidden="true"
                className={`grid h-8 items-center gap-x-3 px-3 max-lg:hidden ${TABLE_HEAD} ${COLS}`}
              >
                {['Organisation', 'Project', 'Stage', 'Last contact', 'People'].map((name) => (
                  <span key={name} className={name === 'Stage' ? STAGE : undefined}>
                    {name}
                  </span>
                ))}
              </div>
              <ul className="flex flex-col py-1.5">
                {rows.map((o) => (
                  <Row
                    key={o.id}
                    organisation={o}
                    contact={contacts?.get(o.id)}
                    narrowing={narrowed(type, touched)}
                  />
                ))}
              </ul>
            </>
          )}
        </>
      )}
    </Block>
  )
}

/** A cell of one of a phone card's lines, which is there when the card has what it says. */
const cardLine = (has: unknown) =>
  has ? 'max-lg:flex max-lg:h-6 max-lg:items-center' : 'max-lg:hidden'

function Row({
  organisation: o,
  contact,
  narrowing,
}: {
  organisation: OrganisationResponse
  /** The last exchange with it, when there was one. */
  contact: LastContact | undefined
  /** How the list is narrowed, as a query: its page's sidebar goes on with it. */
  narrowing: string
}) {
  const standing = o.inProjects[0] ?? null
  const people = peopleNow(o)
  // On a phone, the line of when and how many is there for either.
  const first = contact !== undefined || people > 0
  // The project's line stands off that one; the first line needs no gap of its own.
  const under = first && standing ? 'max-lg:mt-1.5' : ''
  return (
    <li
      data-organisation={o.id}
      className={`grid min-h-10 items-center gap-x-3 px-3 text-ui ${first || standing ? 'max-lg:pb-3' : ''} ${COLS}`}
    >
      {/* On a phone a card, every one the same: the name; when and how many; the project and its
          stage. What a line lacks is left empty, never filled by what comes after; a line with
          neither is not there. */}
      <Link
        to={`/organisations/${o.id}${narrowing}`}
        className="flex min-w-0 items-center gap-3 font-medium text-ink hover:underline max-lg:col-span-2 max-lg:min-h-11"
      >
        <OrganisationMark name={o.name} />
        <span title={o.name} className="truncate">
          {o.name}
        </span>
      </Link>
      <span className={`flex min-w-0 max-lg:order-last max-lg:ml-9 ${cardLine(standing)} ${under}`}>
        {standing && <ProjectNamed standing={standing} />}
      </span>
      <span
        className={`flex min-w-0 max-lg:order-last max-lg:max-w-full max-lg:justify-self-end ${cardLine(standing)} ${under} ${STAGE}`}
      >
        <StageOf standing={standing} />
      </span>
      <span
        className={`flex items-center gap-2 text-meta text-muted max-lg:ml-9 ${cardLine(first)}`}
      >
        {contact && <ContactDay at={contact.lastContact} />}
      </span>
      <span className={`text-meta text-muted max-lg:justify-self-end ${cardLine(first)}`}>
        {people === 0 ? '' : people === 1 ? '1 person' : `${people} people`}
      </span>
    </li>
  )
}

function ContactDay({ at }: { at: LastContact['lastContact'] }) {
  const today = useAccountToday()
  const day = ymd(new Date(at.occurredAt), useTimeZone())
  const Way = at.direction === 'sent' ? SentIcon : ReceivedIcon
  return (
    <>
      {/* Either way on the message tint, as the people overview marks them. */}
      <span className="inline-grid size-6 shrink-0 place-items-center rounded-control bg-communication-bg text-communication-t">
        <Way size={14} aria-hidden="true" />
        <span className="sr-only">{at.direction === 'sent' ? 'Sent' : 'Received'}</span>
      </span>
      <span className="font-mono whitespace-nowrap tabular-nums">
        {day === today ? 'Today' : shortDay(day, today)}
      </span>
    </>
  )
}
