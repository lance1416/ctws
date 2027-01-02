import type { LastContact, OrganisationResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useContext } from 'react'
import { Link } from 'react-router-dom'
import { isUnread } from '../../../platform/http/gone'
import { shortDay, ymd } from '../../../platform/time/dates'
import { DUE_CHIP } from '../../../platform/time/dueTone'
import { UNDERLINE } from '../../../platform/ui/buttonStyles'
import { LAYER } from '../../../platform/ui/layers'
import { BlockFailed, SkeletonRows } from '../../../platform/ui/Block'
import {
  CHANNEL_ICON,
  InTouchIcon,
  KIND_ICON,
  ReceivedIcon,
  SentIcon,
} from '../../../platform/ui/icons'
import { usePhone } from '../../../platform/ui/phone'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { NewContext } from '../../../shell/creates'
import { matches, ModuleEmpty, MORE_PATH } from '../../../shell/layout'
import {
  AreaPage,
  FilterChip,
  ListGroup,
  ListTable,
  noneWords,
  NoneFound,
  SortMenu,
  useAddress,
  useListText,
} from '../../../shell/lists'
import { useRegistry } from '../../../shell/registry'
import { type Contact, lastContactsQuery, organisationsQuery, overviewQuery } from '../api'
import { ofType } from '../components/OrganisationsSidebar'
import { OrganisationMark } from '../components/OrganisationMark'
import { ProjectNamed, StageOf } from '../components/Standing'
import { nextWords, type NextStep } from '../logic/nextWords'
import { isTouched, narrowed } from '../logic/overviewHref'
import { peopleNow } from '../logic/peopleNow'
import { byFile, OTHER, pluralType, typeInSentence } from '../logic/types'

const typeName = (type: string) => (type === OTHER ? OTHER : pluralType(type))

const SORTS = [
  { id: 'name', label: 'Name' },
  { id: 'contact', label: 'Last contact' },
] as const

/**
 * The organisations overview: every one, A to Z, where it stands in its project, when you were last
 * in touch, what comes next and how many people are there. A search narrows it, and so do a type
 * and being in touch lately.
 */
export function OrganisationsOverview() {
  const organisations = useQuery(organisationsQuery())
  const overview = useQuery(overviewQuery())
  const last = useQuery(lastContactsQuery())
  const openNew = useContext(NewContext)
  const creator = useRegistry().creates.find((c) => c.kind === 'organisation')
  const [params, change] = useAddress()
  const text = useListText()
  const type = params.get('type')
  const touched = isTouched(params)
  const sort = SORTS.find((s) => s.id === params.get('sort'))?.id ?? 'name'
  const contacts = last.data && new Map(last.data.map((c) => [c.organisationId as string, c]))
  /** How many of a type were in touch, once it can be said. */
  const touchedOf = (type: string | null) =>
    contacts &&
    organisations.data?.filter((o) => ofType(o, type) && contacts.get(o.id)?.recent).length
  const everyone = organisations.data
  if (everyone?.length === 0) return <ModuleEmpty kind="organisation" />

  const types = [
    ...(overview.data?.types ?? []),
    ...(overview.data?.untyped ? [{ type: OTHER, count: overview.data.untyped }] : []),
  ]
  const clear = () => change({ q: null, type: null, touch: null })
  const filtered = type !== null || touched
  const rows = (everyone ?? [])
    .filter(
      (o) =>
        ofType(o, type) &&
        (!touched || contacts?.get(o.id)?.recent) &&
        (matches(o.name, text.text) || (o.type !== null && matches(o.type, text.text))),
    )
    .sort(byFile)
  const at = (o: OrganisationResponse) => contacts?.get(o.id)?.lastContact?.occurredAt ?? ''
  if (sort === 'contact') rows.sort((a, b) => at(b).localeCompare(at(a)))
  // What comes later would move the rows under a finger: a type's button above them, a card's
  // second line. So the list waits for both, unless one of them fails.
  const isIn = (q: { data: unknown; failureCount: number }) =>
    q.data !== undefined || q.failureCount > 0
  // Being in touch, and the order by it, cannot be said without the contacts.
  const loaded =
    everyone !== undefined &&
    isIn(overview) &&
    (contacts !== undefined || (!touched && sort === 'name' && isIn(last)))
  return (
    <AreaPage
      title="Organisations"
      total={everyone?.length}
      words={['organisation', 'organisations']}
      back={{ to: MORE_PATH, label: 'More' }}
      action={
        creator && {
          label: 'New organisation',
          onPress: () => openNew(creator, { opens: true }),
        }
      }
      search={{ label: 'Find an organisation', ...text }}
      filters={
        <>
          <FilterChip
            icon={InTouchIcon}
            count={touchedOf(type)}
            on={touched}
            onToggle={() => change({ touch: touched ? null : '30' })}
          >
            In touch, last 30 days
          </FilterChip>
          {/* A type is one of several, being in touch a filter over any of them: it stands apart.
              Each says how many rows pressing it would give, the other left as it is. */}
          {overview.data && (
            <div role="group" aria-label="Type" className="flex gap-1.5 lg:flex-wrap">
              <Chip
                on={type === null}
                count={touched ? touchedOf(null) : overview.data.total}
                onPress={() => change({ type: null })}
              >
                All
              </Chip>
              {types.map((t) => (
                <Chip
                  key={t.type}
                  on={type === t.type}
                  count={touched ? touchedOf(t.type) : t.count}
                  onPress={() => change({ type: t.type })}
                >
                  {typeName(t.type)}
                </Chip>
              ))}
            </div>
          )}
        </>
      }
      sort={
        // After the types on a phone's one line, which would push it from under the finger.
        isIn(overview) && (
          <SortMenu
            current={sort}
            choices={SORTS}
            onPick={(id) => change({ sort: id === 'name' ? null : id })}
          />
        )
      }
      narrowed={
        filtered || text.text !== ''
          ? { shown: loaded ? rows.length : undefined, onClear: clear }
          : null
      }
    >
      <ListTable
        label="Organisations"
        cols={COLS}
        heads={HEADS}
        // Without it no row can say when: the list shows, and says what it lacks.
        above={
          !isUnread(organisations) &&
          isUnread(last) && <BlockFailed what="last contacts" onRetry={() => void last.refetch()} />
        }
        rows={
          loaded &&
          rows.length > 0 && (
            <ListGroup>
              {rows.map((o) => (
                <Row
                  key={o.id}
                  organisation={o}
                  contact={contacts?.get(o.id)}
                  narrowing={narrowed(type, touched)}
                />
              ))}
            </ListGroup>
          )
        }
      >
        {isUnread(organisations) ? (
          <BlockFailed what="organisations" onRetry={() => void organisations.refetch()} />
        ) : !loaded ? (
          !isUnread(last) && <SkeletonRows />
        ) : (
          rows.length === 0 && (
            <NoneFound onClear={clear}>
              {text.text === ''
                ? `No ${typeInSentence(type)}${touched ? ' in touch in the last 30 days' : ''}.`
                : noneWords('organisation', text.text, filtered)}
            </NoneFound>
          )
        )}
      </ListTable>
    </AreaPage>
  )
}

function Chip({
  on,
  count,
  onPress,
  children,
}: {
  on: boolean
  count: number | undefined
  onPress: () => void
  children: string
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onPress}
      className={`inline-flex h-7 shrink-0 items-center gap-1.5 rounded-control px-2 text-meta font-medium whitespace-nowrap max-lg:h-8 max-lg:tap ${
        on ? 'bg-select text-ink' : 'bg-hover text-muted hover:text-ink'
      }`}
    >
      {children}
      {count !== undefined && <span className="font-normal text-muted tabular-nums">{count}</span>}
    </button>
  )
}

/**
 * The table's columns; on a phone a card's two. In a narrow table the stage is under its project, so
 * that the name keeps its room.
 */
/** On a phone the project's name keeps 56, after its square and the 36 the lines stand in. */
const COLS =
  'grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)_minmax(0,1fr)_7.5rem_minmax(8.5rem,1.1fr)_5rem] max-lg:grid-cols-[minmax(min(7.5rem,100%-10.625rem),1fr)_minmax(0,auto)] lg:@max-[899px]/table:grid-cols-[minmax(0,2.2fr)_minmax(0,1fr)_7.5rem_minmax(8.5rem,1fr)_5rem]'
/** Only a reader hears the head of the stage there. */
const STAGE = 'lg:@max-[899px]/table:sr-only'
const HEADS = [
  ['Organisation'],
  ['Project'],
  ['Stage', STAGE],
  ['Last contact'],
  ['Next'],
  ['Work there'],
] as const

/** A cell of one of a phone card's lines, which is there when the card has what it says. */
const cardLine = (has: unknown) =>
  has ? 'max-lg:flex max-lg:h-6 max-lg:items-center' : 'max-lg:hidden'

function Row({
  organisation: o,
  contact,
  narrowing,
}: {
  organisation: OrganisationResponse
  /** The last exchange with it and what comes next, when there is either. */
  contact: Contact | undefined
  /** How the list is narrowed, as a query: its page's sidebar goes on with it. */
  narrowing: string
}) {
  const standing = o.inProjects[0] ?? null
  const people = peopleNow(o)
  const today = useAccountToday()
  const next = contact ? nextWords(contact.next, today) : null
  // On a phone, the line of when and how many is there for either.
  const isSaidOnPhone = next !== null && (next.mine === true || next.tone !== 'quiet')
  const first = Boolean(contact?.lastContact) || isSaidOnPhone || people > 0
  // The project's line stands off that one; the first line needs no gap of its own.
  const under = first && standing ? 'max-lg:mt-1.5' : ''
  // A phone's card is a list's; a desk's row, a table's.
  const phone = usePhone()
  const Box = phone ? 'li' : 'div'
  const cell = phone ? undefined : 'cell'
  return (
    <Box
      role={phone ? undefined : 'row'}
      data-organisation={o.id}
      className={`relative grid min-h-10 items-center gap-x-3 border-b border-line px-3 text-ui last:border-b-0 hover:bg-hover lg:@max-[899px]/table:py-1.5 ${first || standing ? 'max-lg:pb-3' : ''} ${COLS}`}
    >
      {/* On a phone a card, every one the same: the name; when and how many; the project and its
          stage. What a line lacks is left empty, never filled by what comes after; a line with
          neither is not there. */}
      <span
        role={phone ? undefined : 'rowheader'}
        className="flex min-w-0 max-lg:col-span-2 max-lg:min-h-11"
      >
        <Link
          to={`/organisations/${o.id}${narrowing}`}
          className="flex w-full min-w-0 items-center gap-3 font-medium text-ink after:absolute after:inset-0 after:content-['']"
        >
          <OrganisationMark name={o.name} />
          <span title={o.name} className="truncate">
            {o.name}
          </span>
        </Link>
      </span>
      <span className="contents lg:@max-[899px]/table:flex lg:@max-[899px]/table:min-w-0 lg:@max-[899px]/table:flex-col">
        <span
          role={cell}
          className={`flex min-w-0 max-lg:order-last max-lg:ml-9 ${cardLine(standing)} ${under}`}
        >
          {standing && <ProjectNamed standing={standing} />}
        </span>
        <span
          role={cell}
          className={`flex min-w-0 max-lg:order-last max-lg:max-w-full max-lg:justify-self-end ${cardLine(standing)} ${under}`}
        >
          <StageOf standing={standing} />
        </span>
      </span>
      <span
        role={cell}
        className={`flex items-center gap-2 text-meta text-muted max-lg:ml-9 ${cardLine(first)}`}
      >
        {contact?.lastContact && <ContactDay at={contact.lastContact} />}
        {/* On a phone what is late, near or mine to do is said beside it. */}
        {next && isSaidOnPhone && <NextChip next={next} className="lg:hidden" />}
      </span>
      <span role={cell} className="flex min-w-0 max-lg:hidden">
        {next &&
          (next.tone === 'quiet' ? (
            // A long name is cut before its day is.
            <span
              title={next.on && `${next.text}, ${next.on}`}
              className="flex min-w-0 gap-1 text-meta text-muted"
            >
              <span className="truncate">{next.text}</span>
              {next.on && <span className="shrink-0">{next.on}</span>}
            </span>
          ) : (
            <NextChip next={next} />
          ))}
      </span>
      <span
        role={cell}
        className={`text-meta text-muted max-lg:justify-self-end ${cardLine(first)}`}
      >
        {people > 0 && (
          <span>
            {people}{' '}
            <span className="lg:sr-only">{people === 1 ? 'works there' : 'work there'}</span>
          </span>
        )}
      </span>
    </Box>
  )
}

/** What comes next, in the colour of its day; amber when a reply has not come. */
function NextChip({ next, className = '' }: { next: NextStep; className?: string }) {
  return (
    <span
      className={`inline-flex h-6 items-center rounded-control px-2 text-meta font-medium whitespace-nowrap ${
        DUE_CHIP[next.tone]
      } ${className}`}
    >
      {next.text}
    </span>
  )
}

/** The last exchange, by its day, opening it. A phone's card is one press. */
function ContactDay({ at }: { at: LastContact['lastContact'] }) {
  const today = useAccountToday()
  const day = ymd(new Date(at.occurredAt), useTimeZone())
  const meeting = at.kind === 'meeting'
  const [Way, word] = {
    sent: [SentIcon, 'Sent'] as const,
    received: [ReceivedIcon, 'Received'] as const,
    met: [CHANNEL_ICON.in_person, 'Met'] as const,
    meeting: [KIND_ICON.meeting, 'Met'] as const,
  }[at.kind]
  const said = (
    <>
      {/* On the tint of what it was, as the people overview marks them. */}
      <span
        className={`inline-grid size-6 shrink-0 place-items-center rounded-control ${meeting ? 'bg-meeting-bg text-meeting-t' : 'bg-communication-bg text-communication-t'}`}
      >
        <Way size={14} aria-hidden="true" />
        <span className="sr-only">{word}</span>
      </span>
      <span className="font-mono whitespace-nowrap tabular-nums">
        {day === today ? 'Today' : shortDay(day, today)}
      </span>
    </>
  )
  if (usePhone()) return <span className="inline-flex items-center gap-2">{said}</span>
  return (
    <Link
      to={
        at.kind === 'meeting'
          ? `/meetings/${at.meetingId}?at=${encodeURIComponent(at.recurrenceId)}`
          : `/communication/${at.communicationId}`
      }
      className={`relative ${LAYER.raised} inline-flex items-center gap-2 hover:text-ink ${UNDERLINE}`}
    >
      {said}
    </Link>
  )
}
