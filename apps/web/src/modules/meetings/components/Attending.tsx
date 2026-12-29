import type { ContactBefore, MeetingOccurrence, PersonResponse } from '@ctws/contracts'
import { avatarInitials, currentRole, workplaceOf } from '@ctws/core'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Avatar } from '../../../platform/ui/Avatar'
import { shortDay, ymd } from '../../../platform/time/dates'
import { DetailPane } from '../../../platform/ui/DetailPane'
import { boxed } from '../../../platform/ui/formStyles'
import { CloseIcon, ForwardIcon, KIND_ICON, PLACE_ICON } from '../../../platform/ui/icons'
import { ICON_BUTTON } from '../../../platform/ui/buttonStyles'
import { initialsOf, useAccountToday, useMe, useTimeZone } from '../../../shell/auth'
import { ThingName, useCloseIfOpen, useIsInspecting } from '../../../shell/inspector'
import { OrganisationMark } from '../../organisations'
import { Waiting } from '../../../platform/ui/Waiting'
import { usePeople } from '../../people'
import { contactsBeforeQuery } from '../api'

/** Past this many, the list is a row of faces, counted by organisation. */
const LISTED = 7

/** The full list shows this many of an organisation before "N more at …". */
const PER_GROUP = 5

type Attendee = { id: string; name: string; person: PersonResponse | undefined }

const titleOf = (a: Attendee) => (a.person ? currentRole(a.person.roles)?.title : null)

/** The attendees by where they work now (none is "Others"), the largest first, "Others" last. */
function byWorkplace(people: readonly Attendee[]) {
  const groups = new Map<string, Attendee[]>()
  for (const a of people) {
    const at = (a.person && workplaceOf(a.person)) ?? ''
    groups.set(at, [...(groups.get(at) ?? []), a])
  }
  return [...groups.entries()]
    .map(([name, members]) => ({ name, members }))
    .sort((a, b) => (a.name === '' ? 1 : b.name === '' ? -1 : b.members.length - a.members.length))
}

/**
 * Who is in it: you first, then each attendee. A big meeting is a row of faces and "+N", with
 * All N opening the whole list beside the page.
 */
export function Attending({ meeting: m }: { meeting: MeetingOccurrence }) {
  const people = usePeople()
  const me = useMe().data
  const contacts = useQuery(contactsBeforeQuery(m)).data
  const lastWith = (a: Attendee) => contacts?.find((c) => c.personId === a.id)?.last
  const [all, setAll] = useState(false)
  const isInspecting = useIsInspecting()
  const closeInspector = useCloseIfOpen()
  const attendees: Attendee[] = m.attendees.map((a) => ({
    ...a,
    person: people.data?.find((p) => p.id === a.id),
  }))
  const initials = (a: Attendee) => (a.person ? avatarInitials(a.person) : null)
  const count = attendees.length + 1
  return (
    <section aria-label="Attending" className="flex flex-col gap-2.5">
      <h2 className="flex items-center gap-2 text-ui font-medium text-ink">
        <KIND_ICON.person size={16} aria-hidden="true" className="text-muted" />
        Attending
        <span className="text-meta font-normal text-muted tabular-nums">{count}</span>
      </h2>
      {/* Who they are, their initials and where they work, waits for the people to be read. */}
      {people.isPending ? (
        <Waiting />
      ) : attendees.length <= LISTED ? (
        <ul className="flex flex-col gap-2 pl-6">
          <li className="flex items-center gap-2.5 text-ui text-ink">
            <Avatar initials={me ? initialsOf(me) : null} photo={me?.avatarId ?? null} />
            You
          </li>
          {attendees.map((a) => (
            <Attends key={a.id} attendee={a} initials={initials(a)} last={lastWith(a)} />
          ))}
        </ul>
      ) : (
        <div className="flex flex-col gap-2 pl-6">
          <span className="flex items-center" aria-label={`${count} people`}>
            {attendees.slice(0, LISTED).map((a) => (
              // Each covers only a sliver of the one before, so every face's letters show.
              <span key={a.id} className="-ml-0.5 first:ml-0 rounded-full ring-2 ring-panel">
                <Avatar initials={initials(a)} photo={a.person?.avatarId ?? null} />
              </span>
            ))}
            <span className="ml-1.5 text-meta text-muted tabular-nums">
              +{attendees.length - LISTED}
            </span>
          </span>
          <ul className="flex flex-col gap-1">
            {byWorkplace(attendees).map((g) => (
              <li
                key={g.name || 'others'}
                className="flex items-center justify-between gap-2 text-ui text-ink"
              >
                <span className="truncate">{g.name || 'Others'}</span>
                <span className="text-meta text-muted tabular-nums">{g.members.length}</span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => {
              closeInspector()
              setAll(true)
            }}
            className="inline-flex h-7 items-center gap-1 self-start rounded-control bg-hover px-2.5 text-meta font-medium text-ink hover:bg-select max-lg:tap"
          >
            All {count}
            <ForwardIcon size={12} aria-hidden="true" />
          </button>
        </div>
      )}
      {/* What a row opens takes the list's place; closed, the list is back. */}
      {all && !isInspecting && (
        <EveryAttendee
          attendees={attendees}
          initials={initials}
          lastWith={lastWith}
          onClose={() => setAll(false)}
        />
      )}
    </section>
  )
}

/** Someone in it: their name opens them; under it, the last message or meeting with them opens that. */
function Attends({
  attendee: a,
  initials,
  last,
  title,
}: {
  attendee: Attendee
  initials: string | null
  last: ContactBefore | undefined
  /** What they do, in the whole list. */
  title?: string | null | undefined
}) {
  const under = title || last
  return (
    <li
      className={`flex min-w-0 gap-2.5 ${under ? 'items-start max-lg:min-h-14' : 'items-center'}`}
    >
      <Avatar initials={initials} photo={a.person?.avatarId ?? null} />
      <div className="flex min-w-0 flex-1 flex-col items-start">
        <Link
          to={`/people/${a.id}`}
          className={`flex max-w-full min-w-0 items-center text-ui text-ink hover:underline ${under ? 'min-h-6 max-lg:tap' : 'max-lg:min-h-11'}`}
        >
          <span className="truncate">{a.name}</span>
        </Link>
        {title && <span className="max-w-full truncate text-meta text-muted">{title}</span>}
        {last && <LastContact last={last} />}
      </div>
    </li>
  )
}

function LastContact({ last }: { last: ContactBefore }) {
  const today = useAccountToday()
  const timeZone = useTimeZone()
  const message = last.type === 'communication'
  const Icon = message ? KIND_ICON.communication : KIND_ICON.meeting
  return (
    <span data-last-contact className="flex max-w-full flex-wrap items-center gap-x-2 gap-y-1">
      <ThingName
        type={last.type}
        id={last.id}
        at={message ? undefined : last.recurrenceId}
        className="inline-flex min-h-6 items-center gap-1.5 text-meta text-muted hover:text-ink hover:underline max-lg:tap"
      >
        <Icon size={12} aria-hidden="true" className="shrink-0" />
        {message ? 'Message' : 'Met'} {shortDay(ymd(new Date(last.at), timeZone), today)}
      </ThingName>
      {message && last.turn && (
        <span className="inline-flex h-5.5 items-center rounded-control bg-hover px-2 text-meta font-medium whitespace-nowrap text-ink">
          {last.turn === 'me' ? 'Your turn' : 'Awaiting'}
        </span>
      )}
    </span>
  )
}

/** Everyone in it, beside the page: found by name, grouped by where they work. */
function EveryAttendee({
  attendees,
  initials,
  lastWith,
  onClose,
}: {
  attendees: Attendee[]
  initials: (a: Attendee) => string | null
  lastWith: (a: Attendee) => ContactBefore | undefined
  onClose: () => void
}) {
  const [asked, setAsked] = useState('')
  const [open, setOpen] = useState<Set<string>>(new Set())
  const words = asked.trim().toLocaleLowerCase()
  const shown = attendees.filter((a) => a.name.toLocaleLowerCase().includes(words))
  return (
    <DetailPane label="Attending" onClose={onClose}>
      <div className="flex flex-col gap-3">
        <div className="flex items-center gap-2">
          <KIND_ICON.person size={16} aria-hidden="true" className="text-muted" />
          <h2 className="flex-1 text-ui font-medium text-ink">Attending</h2>
          <span className="text-meta text-muted tabular-nums">{attendees.length + 1}</span>
          <button type="button" onClick={onClose} aria-label="Close" className={ICON_BUTTON}>
            <CloseIcon size={16} aria-hidden="true" />
          </button>
        </div>
        <label className={`${boxed} flex items-center gap-2`}>
          <PLACE_ICON.search size={14} aria-hidden="true" className="text-muted" />
          <input
            type="search"
            aria-label="Find a person"
            placeholder="Find a person"
            autoFocus
            value={asked}
            onChange={(e) => setAsked(e.target.value)}
            data-bare
            className="min-w-0 flex-1 bg-transparent"
          />
        </label>
        {byWorkplace(shown).map((g) => {
          const key = g.name || 'others'
          const listed = words || open.has(key) ? g.members : g.members.slice(0, PER_GROUP)
          const more = g.members.length - listed.length
          return (
            <section key={key} aria-label={g.name || 'Others'} className="flex flex-col gap-1.5">
              <h3 className="flex items-center gap-2 text-ui font-medium text-ink">
                {/* The organisation's mark before its name; "Others" has none. */}
                {g.name ? (
                  <OrganisationMark name={g.name} />
                ) : (
                  <KIND_ICON.person size={16} aria-hidden="true" className="text-muted" />
                )}
                <span className="flex-1 truncate">{g.name || 'Others'}</span>
                <span className="text-meta font-normal text-muted tabular-nums">
                  {g.members.length}
                </span>
              </h3>
              <ul className="flex flex-col gap-1.5">
                {listed.map((a) => (
                  <Attends
                    key={a.id}
                    attendee={a}
                    initials={initials(a)}
                    last={lastWith(a)}
                    title={titleOf(a)}
                  />
                ))}
              </ul>
              {more > 0 && (
                <button
                  type="button"
                  onClick={() => setOpen(new Set([...open, key]))}
                  className="self-start pl-8 text-meta text-muted hover:text-ink"
                >
                  {more} more at {g.name || 'Others'}
                </button>
              )}
            </section>
          )
        })}
      </div>
    </DetailPane>
  )
}
