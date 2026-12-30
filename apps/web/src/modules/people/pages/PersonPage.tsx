import { avatarInitials, workplaceOf } from '@ctws/core'
import { personId, type PersonResponse } from '@ctws/contracts'
import { useQuery } from '@tanstack/react-query'
import { useContext } from 'react'
import { useNavigate } from 'react-router-dom'
import { keyLabel } from '../../../platform/keyboard/keys'
import { countdownPhrase, shortDay } from '../../../platform/time/dates'
import { Avatar } from '../../../platform/ui/Avatar'
import { CakeIcon, CameraIcon, InTouchIcon, KIND_ICON } from '../../../platform/ui/icons'
import { isFirstRead } from '../../../platform/http/gone'
import { InOrder, useHoldsBelow } from '../../../platform/ui/InOrder'
import { OneLine } from '../../../platform/ui/OneLine'
import { usePhone } from '../../../platform/ui/phone'
import { useAccountToday } from '../../../shell/auth'
import { Connections, prefetchConnections, useAskedJob } from '../../../shell/connections'
import { NewContext } from '../../../shell/creates'
import { ThingName, useIsInPanel } from '../../../shell/inspector'
import type { PrefetchAt } from '../../../shell/layout'
import { useRegistry } from '../../../shell/registry'
import { ReminderChip } from '../../../shell/reminders'
import { WebLinksBlock } from '../../../shell/webLinks'
import { NotesInPlace, ThingHead, Values } from '../../../shell/thing'
import { prefetchTimeline, Timeline } from '../../../shell/timeline'
import { MentionedWithoutAt } from '../../../shell/unlinked'
import { circlesQuery, peopleQuery, personTouchQuery } from '../api'
import { DueTag } from '../components/DueTag'
import { PersonMore } from '../components/PersonMore'
import { PersonPhoto, usePersonPhoto } from '../components/PersonPhoto'
import { Reach } from '../components/Reach'
import { useNarrowed } from '../hooks/useNarrowed'
import { usePersonNotes } from '../hooks/usePersonNotes'
import { usePersonName, usePersonValues } from '../hooks/usePersonValues'
import { inOrder } from '../logic/jobs'

/** A birthday this near shows on the head, as the overview's block counts near. */
const SOON_DAYS = 30

const TAG =
  'inline-flex h-5.5 max-w-full min-w-0 items-center gap-1 rounded-control px-2 text-meta font-medium whitespace-nowrap'

/**
 * What a person's page reads, started as soon as the session is known, all at once rather than each
 * after the last.
 */
export function prefetchPerson({ qc, params }: PrefetchAt): void {
  const parsed = personId.safeParse(params.id)
  if (!parsed.success) return
  const of = { type: 'person' as const, id: parsed.data }
  void qc.prefetchQuery(peopleQuery())
  void qc.prefetchQuery(circlesQuery())
  void qc.prefetchQuery(personTouchQuery(of.id))
  prefetchConnections(qc, of)
  prefetchTimeline(qc, of)
}

/**
 * A person's page: who they are, each value changed where it is read; everything connected to them;
 * and the timeline of what was said and done with them.
 */
export function PersonPage({ person: p }: { person: PersonResponse }) {
  const phone = usePhone()
  const panel = useIsInPanel()
  const thing = { type: 'person' as const, id: p.id, title: p.name }
  const fields = usePersonValues(p)
  const notes = usePersonNotes(p)
  const photo = usePersonPhoto(p)
  const asked = useAskedJob(p.id)
  const job = inOrder(p.roles).find((r) => r.organisationId === asked.at)
  const head = <PersonHead person={p} photo={photo} />
  const values = (
    <Values
      of={p.name}
      fields={fields}
      opens={job ? `job-${job.id}` : null}
      onOpened={asked.onOpened}
      adds={
        photo && p.avatarId === null
          ? [{ id: 'photo', label: 'Photo', icon: CameraIcon, run: photo.choose }]
          : []
      }
      section={{
        id: 'notes',
        label: 'Notes',
        icon: KIND_ICON.note,
        isFilled: notes.text.trim() !== '',
        body: (opened) => <NotesInPlace title={p.name} notes={notes} autoFocus={opened} />,
      }}
    />
  )
  const connections = <Connections of={thing} />
  const webLinks = (
    <WebLinksBlock
      owner={{ type: 'person', id: p.id }}
      title={p.name}
      projectId={null}
      flat={panel}
    />
  )
  const timeline = <Timeline of={thing} filters />
  const unlinked = <MentionedWithoutAt of={thing} />
  if (panel)
    return (
      <InOrder className="flex flex-col">
        {head}
        {values}
        {connections}
        <div className="border-t border-line">{webLinks}</div>
        <div className="border-t border-line p-4">{timeline}</div>
        {unlinked}
      </InOrder>
    )
  return (
    <InOrder className="@container/person flex flex-col gap-4">
      {head}
      {phone ? (
        <InOrder className="flex flex-col gap-4">
          <Reach person={p} />
          {values}
          {connections}
          {webLinks}
          {timeline}
          {unlinked}
        </InOrder>
      ) : (
        // By the page's own width: a form open beside it leaves room for one column.
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[640px]/person:grid-cols-[17.5rem_minmax(0,1fr)] xl:@min-[640px]/person:grid-cols-[20rem_minmax(0,1fr)]">
          <InOrder className="flex min-w-0 flex-col gap-4">
            {values}
            {webLinks}
          </InOrder>
          <InOrder className="flex min-w-0 flex-col gap-5">
            {connections}
            {timeline}
            {unlinked}
          </InOrder>
        </div>
      )}
    </InOrder>
  )
}

function PersonHead({
  person: p,
  photo,
}: {
  person: PersonResponse
  photo: ReturnType<typeof usePersonPhoto>
}) {
  const navigate = useNavigate()
  const narrowing = useNarrowed()
  const panel = useIsInPanel()
  const openNew = useContext(NewContext)
  const log = useRegistry().creates.find((c) => c.kind === 'communication')
  const today = useAccountToday()
  const { name } = usePersonName(p)
  const read = useQuery(personTouchQuery(p.id))
  useHoldsBelow(isFirstRead(read))
  const touch = read.data
  const thing = { type: 'person' as const, id: p.id, title: p.name }
  const now = inOrder(p.roles).filter((r) => r.to === null)
  // Written on them before there were roles: a name, with no page of its own.
  const typed = p.roles.length === 0 ? workplaceOf(p) : null
  const soon = p.birthday && p.birthday.next.inDays <= SOON_DAYS ? p.birthday : null
  const first = now[0]
  return (
    <ThingHead
      mark={<PersonPhoto person={p} picker={photo} size={panel ? 40 : 56} />}
      smallMark={<Avatar initials={avatarInitials(p)} photo={p.avatarId} />}
      state={first && <Work>{first.organisationName}</Work>}
      name={name}
      needsName="Give them a name."
      main={
        log && {
          label: 'Log a message',
          short: 'Log',
          icon: KIND_ICON.communication,
          keys: keyLabel('N X'),
          run: () => openNew(log, { opens: false, about: thing }),
        }
      }
      menu={<PersonMore person={p} onDeleted={() => navigate(`/people${narrowing}`)} />}
    >
      {now.map((r) => (
        <span
          key={r.organisationId}
          className="inline-flex max-w-full min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1 text-ui text-muted *:min-w-0"
        >
          {r.title && <span className="wrap-anywhere">{r.title}</span>}
          <ThingName
            type="organisation"
            id={r.organisationId}
            className="max-w-full hover:underline max-lg:tap"
          >
            <Work>{r.organisationName}</Work>
          </ThingName>
        </span>
      ))}
      {typed && <Work>{typed}</Work>}
      {soon && (
        <span className={`${TAG} bg-person-bg text-person-t`}>
          <CakeIcon size={12} aria-hidden="true" />
          Birthday {countdownPhrase(soon.next.inDays)}
        </span>
      )}
      {/* A message either way or a meeting together; a Bcc is not. */}
      {touch?.lastInTouch && (
        <span className={`${TAG} bg-hover text-muted`}>
          <InTouchIcon size={12} aria-hidden="true" />
          Last in touch {shortDay(touch.lastInTouch, today)}
        </span>
      )}
      {touch?.dueOn && touch.dueOn <= today && <DueTag on={touch.dueOn} today={today} />}
      <ReminderChip thing={thing} />
    </ThingHead>
  )
}

function Work({ children }: { children: string }) {
  return (
    <span className={`${TAG} bg-organisation-bg text-organisation-t`}>
      <KIND_ICON.organisation size={12} aria-hidden="true" className="shrink-0" />
      <OneLine>{children}</OneLine>
    </span>
  )
}
