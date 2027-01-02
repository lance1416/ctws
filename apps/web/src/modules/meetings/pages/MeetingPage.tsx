import type { MeetingOccurrence } from '@ctws/contracts'
import { clockTime } from '@ctws/core/clock'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { ValueInPlace } from '../../../platform/forms/useValueInPlace'
import { space } from '../../../platform/http/space'
import { weekdayDay } from '../../../platform/time/dates'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import {
  DescriptionIcon,
  JoinIcon,
  KIND_ICON,
  WebAddressIcon,
  NewIcon,
  PLACE_ICON,
  RepeatIcon,
} from '../../../platform/ui/icons'
import { InOrder, useHoldsBelow } from '../../../platform/ui/InOrder'
import { usePhone } from '../../../platform/ui/phone'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { Connections } from '../../../shell/connections'
import { useOpenNew } from '../../../shell/creates'
import { ThingName, useIsInPanel } from '../../../shell/inspector'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { useRegistry } from '../../../shell/registry'
import { ReminderChip } from '../../../shell/reminders'
import { WebLinksBlock, webLinksQuery } from '../../../shell/webLinks'
import { ThingHead, Values } from '../../../shell/thing'
import { Timeline } from '../../../shell/timeline'
import { everyWords } from '../api'
import { Description } from '../components/Description'
import { EarlierInSeries, occurrenceTo } from '../components/EarlierInSeries'
import { FromEarlier } from '../components/FromEarlier'
import { MeetingMore } from '../components/MeetingMore'
import { MeetingNotes } from '../components/MeetingNotes'
import { useMeetingValues } from '../hooks/useMeetingValues'
import { dayOf } from '../logic/dayOf'
import { MEETINGS_ID } from '../logic/id'
import { joinLink } from '../logic/meetingPlace'

const TAG =
  'inline-flex h-5.5 max-w-full min-w-0 items-center gap-1 rounded-control px-2 text-meta font-medium whitespace-nowrap'

/**
 * One date of a meeting: what it is, each value changed where it is read; what was said on it; the
 * dates before it; and everything connected to it. In the inspector, the same in one column.
 */
export function MeetingPage({
  meeting: m,
  writing = false,
  line,
}: {
  meeting: MeetingOccurrence
  /** Opened to write its notes: the cursor is in them. */
  writing?: boolean
  /** Opened at one line of its notes, from 0. */
  line?: number | undefined
}) {
  const phone = usePhone()
  const panel = useIsInPanel()
  const { name, first, rest, description, question } = useMeetingValues(m)
  // Its day and time, then how that repeats; on a phone the place comes with them.
  const inOrder = [...first.slice(0, 2), ...rest.slice(0, 1), ...first.slice(2), ...rest.slice(1)]
  // A phone's two cards: what has no value yet is offered in the second alone.
  const isRead = (f: (typeof first)[number]) => f.says !== null || f.notSaved !== null
  const whenAndWhere = first.filter(isRead)
  const others = [...first.filter((f) => !isRead(f)), ...rest]
  const thing = { type: 'meeting' as const, id: m.meetingId, title: m.title }
  const owner = { type: 'meeting' as const, id: m.meetingId }
  const hasWebLinks = (useQuery(webLinksQuery(owner)).data?.length ?? 0) > 0
  // Counted, so that a second press opens its form again.
  const [adding, setAdding] = useState(0)
  const more = {
    of: name.shown,
    adds: [
      // A team meets all of it or some: there is always who attends, and no one else to add.
      ...(space.team
        ? []
        : [{ id: 'person', label: 'Person', icon: KIND_ICON.person, opens: 'attending' }]),
      {
        id: 'webLink',
        label: 'Web link',
        icon: WebAddressIcon,
        run: () => setAdding((n) => n + 1),
      },
    ],
    section: {
      id: 'description',
      label: 'Description',
      icon: DescriptionIcon,
      isFilled: description.shown !== '' || description.notSaved !== null,
      body: (opened: boolean) => <Description value={description} opened={opened} />,
    },
  }
  const head = <MeetingHead meeting={m} name={name} />
  const notes = (
    <FromEarlier meeting={m}>
      <MeetingNotes meeting={m} writing={writing} line={line} />
    </FromEarlier>
  )
  const connections = <Connections of={thing} also={<NewTask meeting={m} />} />
  const webLinks = (hasWebLinks || adding > 0) && (
    <WebLinksBlock
      key={adding}
      owner={owner}
      title={m.title}
      projectId={m.projectId}
      flat={panel}
      startAdding={adding > 0}
      onEmpty={() => setAdding(0)}
      // A series' web links are on every one of its meetings.
      note={
        m.rrule && (
          <p className="flex gap-1.5 px-1 text-meta text-muted">
            <RepeatIcon size={12} aria-hidden="true" className="mt-[0.2em] shrink-0" />
            {`${m.title} repeats. These show on every meeting in the series; the join link stays in the meeting itself.`}
          </p>
        )
      }
    />
  )
  const timeline = <Timeline of={thing} made={m} />
  if (panel)
    return (
      <InOrder className="flex flex-col">
        {head}
        <Values fields={inOrder} {...more} />
        {notes}
        <EarlierInSeries meeting={m} />
        {connections}
        {webLinks && <div className="border-t border-line">{webLinks}</div>}
        <div className="border-t border-line p-4">{timeline}</div>
        {question}
      </InOrder>
    )
  return (
    <InOrder className="@container/meeting flex flex-col gap-4">
      {head}
      {phone ? (
        // When and where, then what was said: both on the first screen.
        <InOrder className="flex flex-col gap-4">
          <Values of={name.shown} fields={whenAndWhere} />
          {notes}
          <Values fields={others} label="More details" {...more} />
          <EarlierInSeries meeting={m} />
          {connections}
          {webLinks}
          {timeline}
        </InOrder>
      ) : (
        // By the page's own width: a form open beside it leaves room for one column.
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 @min-[640px]/meeting:grid-cols-[17.5rem_minmax(0,1fr)] xl:@min-[640px]/meeting:grid-cols-[20rem_minmax(0,1fr)]">
          <InOrder className="flex min-w-0 flex-col gap-4">
            <Values fields={inOrder} {...more} />
            {webLinks}
          </InOrder>
          <InOrder className="flex min-w-0 flex-col gap-4">
            {notes}
            <EarlierInSeries meeting={m} />
            {connections}
            {timeline}
          </InOrder>
        </div>
      )}
      {question}
    </InOrder>
  )
}

function MeetingHead({
  meeting: m,
  name,
}: {
  meeting: MeetingOccurrence
  name: ValueInPlace<string>
}) {
  const navigate = useNavigate()
  const panel = useIsInPanel()
  const today = useAccountToday()
  const zone = useTimeZone()
  const projects = useEveryProject()
  const project = projects.data?.find((p) => p.id === m.projectId)
  useHoldsBelow(m.projectId !== null && !project && !projects.isSuccess && !projects.unread)
  const day = dayOf(m, zone)
  const join = joinLink(m.joinUrl, m.location)
  const Calendar = PLACE_ICON.calendar
  const when = (
    <span className={`${TAG} bg-meeting-bg text-meeting-t`}>
      <Calendar size={12} aria-hidden="true" className="shrink-0" />
      {day === today ? 'Today' : weekdayDay(day, today)} {clockTime(new Date(m.startsAt), zone)}
    </span>
  )
  return (
    <ThingHead
      mark={<Mark size={panel ? 40 : 56} />}
      smallMark={<Mark size={24} />}
      state={when}
      name={name}
      needsName="Title is required"
      main={join ? { label: 'Join', short: 'Join', icon: JoinIcon, href: join } : undefined}
      menu={
        <MeetingMore
          meeting={m}
          onGone={(scope, last) => {
            // One cancelled: its own address says so, with the way to take it back.
            if (scope === 'one') navigate(occurrenceTo(m), { replace: true })
            else navigate(last ? occurrenceTo(last) : `/${MEETINGS_ID}`, { replace: true })
          }}
        />
      }
    >
      {when}
      {m.rrule && (
        <span className={`${TAG} bg-hover text-muted`}>
          <RepeatIcon size={12} aria-hidden="true" className="shrink-0" />
          {everyWords(m.rrule)}
        </span>
      )}
      {project && (
        <span className="inline-flex min-w-0 items-center gap-1.5 text-ui text-muted">
          <ProjectSquare project={project} />
          <ThingName
            type="project"
            id={project.id}
            title={project.name}
            className="truncate hover:text-ink hover:underline max-lg:tap"
          >
            {project.name}
          </ThingName>
        </span>
      )}
      <ReminderChip thing={{ type: 'meeting', id: m.meetingId, title: m.title }} />
    </ThingHead>
  )
}

function Mark({ size }: { size: 24 | 40 | 56 }) {
  const box = {
    56: 'size-14 rounded-container',
    40: 'size-10 rounded-container',
    24: 'size-6 rounded-control',
  }[size]
  return (
    <span
      aria-hidden="true"
      className={`inline-grid shrink-0 place-items-center bg-meeting-bg text-meeting-t ${box}`}
    >
      <KIND_ICON.meeting size={size === 56 ? 24 : size === 40 ? 20 : 14} />
    </span>
  )
}

/** A task from this meeting, in one press: it stays here, among its connections. */
function NewTask({ meeting: m }: { meeting: MeetingOccurrence }) {
  const openNew = useOpenNew()
  const creator = useRegistry().creates.find((c) => c.kind === 'task')
  return (
    creator && (
      <button
        type="button"
        onClick={() =>
          openNew(creator, {
            opens: false,
            about: { type: 'meeting', id: m.meetingId, title: m.title, projectId: m.projectId },
          })
        }
        className={`${BUTTON.small} max-lg:border-0 max-lg:text-prose`}
      >
        <NewIcon size={16} aria-hidden="true" />
        Task
      </button>
    )
  )
}
