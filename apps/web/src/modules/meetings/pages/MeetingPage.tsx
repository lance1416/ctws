import { ruleEndDay, type MeetingOccurrence } from '@ctws/contracts'
import { clockTime } from '@ctws/core/clock'
import { useQuery } from '@tanstack/react-query'
import { useState, type ReactNode } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { shortDay, weekdayOf } from '../../../platform/time/dates'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import {
  DurationIcon,
  EditIcon,
  JoinIcon,
  KIND_ICON,
  PlacesIcon,
  RepeatIcon,
  type IconComponent,
} from '../../../platform/ui/icons'
import { Block } from '../../../platform/ui/Block'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { useKindBlocks } from '../../../shell/links'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { useRegistry } from '../../../shell/registry'
import { usePeople } from '../../people'
import { earlierQuery, repeatLabel, seriesEndQuery, wholeNotesQuery, withUntil } from '../api'
import { Waiting } from '../../../platform/ui/Waiting'
import { Attending } from '../components/Attending'
import { EarlierInSeries, occurrenceTo } from '../components/EarlierInSeries'
import { OccurrenceNotes } from '../components/OccurrenceNotes'
import { ScopeChoice } from '../components/ScopeChoice'
import { joinLink, meetingLink } from '../logic/meetingPlace'
import { dayOf } from '../logic/dayOf'
import { MEETINGS_ID } from '../logic/id'
import { MeetingMore } from '../components/MeetingMore'
import { ReminderChip } from '../../../shell/reminders'

const TAG = 'inline-flex h-5.5 items-center gap-1 rounded-control px-2 text-meta font-medium'

/** Where an occurrence is edited, and how far the edit reaches. */
const editTo = (m: MeetingOccurrence, scope: string) =>
  `/${MEETINGS_ID}/${m.meetingId}/edit?${new URLSearchParams({ at: m.recurrenceId, scope })}`

/** One occurrence's page. */
export function MeetingPage({
  meeting: m,
  writing,
}: {
  meeting: MeetingOccurrence
  /** Opened from "Write": straight into this occurrence's notes. */
  writing: boolean
}) {
  const registry = useRegistry()
  const { blocks, ready, picker } = useKindBlocks({
    of: { type: 'meeting', id: m.meetingId },
    kinds: (['task'] as const).filter((k) => registry.relations.some((r) => r.type === k)),
    owned: [],
    titles: { task: 'Tasks from these meetings' },
    none: () => 'None yet',
    linkedRows: registry.personLinked,
    creatorFor: (kind) => registry.creates.find((c) => c.kind === kind) ?? null,
    sayAdd: true,
    resources: {
      title: m.title,
      projectId: m.projectId,
      // A series' resources are on every one of its meetings.
      note: m.rrule && (
        <p className="flex gap-1.5 px-1 text-meta text-muted">
          <RepeatIcon size={12} aria-hidden="true" className="mt-[0.2em] shrink-0" />
          {`${m.title} repeats. These show on every meeting in the series; the join link stays in the meeting itself.`}
        </p>
      ),
    },
  })
  // The notes, the earlier ones and the linked tasks decide the column's shape: it waits for all
  // of them, one bar. Read here, so the blocks find them in when they are drawn.
  const zone = useTimeZone()
  const notes = useQuery(wholeNotesQuery(m.meetingId))
  const earlier = useQuery(earlierQuery(m.meetingId, dayOf(m, zone)))
  // Read once, well or not: a failed one read again is pending once more, and waiting on that
  // would take its block away, whose return reads it again, without end.
  const allIn = ready && notes.isFetched && earlier.isFetched
  return (
    <div className="flex flex-col gap-4">
      <MeetingHead meeting={m} />
      {/* The tasks go under the notes, one block after another however tall the left column
          is. */}
      <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-[16.5rem_minmax(0,1fr)]">
        <Profile meeting={m} />
        <div className="flex min-w-0 flex-col gap-4">
          {!allIn ? (
            <Waiting />
          ) : (
            <>
              {m.note && (
                // What the meeting is about, the same on every date; the notes are of this one.
                <Block kind="meeting" title="Description">
                  <p className="max-w-reading px-4 py-3 text-ui break-words whitespace-pre-wrap text-ink">
                    {m.note}
                  </p>
                </Block>
              )}
              <OccurrenceNotes key={m.recurrenceId} meeting={m} writing={writing} />
              <EarlierInSeries meeting={m} />
              {blocks}
              {picker}
            </>
          )}
        </div>
      </div>
    </div>
  )
}

function MeetingHead({ meeting: m }: { meeting: MeetingOccurrence }) {
  const today = useAccountToday()
  const navigate = useNavigate()
  const project = useEveryProject().data?.find((p) => p.id === m.projectId)
  const zone = useTimeZone()
  const day = dayOf(m, zone)
  const earlier = useQuery({ ...earlierQuery(m.meetingId, day), enabled: m.rrule !== null })
  const ends = useQuery({ ...seriesEndQuery(m.meetingId), enabled: ruleEndDay(m.rrule) !== null })
  const [asking, setAsking] = useState(false)
  const join = joinLink(m.joinUrl, m.location)
  // "The whole series" changes this part of it: earlier parts stay as they were.
  const firstDay = dayOf(earlier.data?.findLast((o) => o.meetingId === m.meetingId) ?? m, zone)
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span
        aria-hidden="true"
        className="inline-grid size-14 shrink-0 place-items-center rounded-container bg-meeting-bg text-meeting-t"
      >
        <KIND_ICON.meeting size={24} />
      </span>
      {/* On a phone the name wraps; the buttons go under it, on the left. */}
      <div className="flex min-w-0 flex-1 flex-col gap-1 max-lg:basis-[calc(100%-5rem)]">
        <h1
          tabIndex={-1}
          className="truncate text-title focus:outline-none max-lg:overflow-visible max-lg:whitespace-normal"
        >
          {m.title}
        </h1>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className={`${TAG} bg-meeting-bg text-meeting-t`}>
            {weekdayOf(day, true)}, {shortDay(day, today)}
          </span>
          {m.rrule && (
            <span className={`${TAG} bg-hover text-muted`}>
              <RepeatIcon size={12} aria-hidden="true" />
              {repeatLabel(withUntil(m.rrule, ends.data ?? null), m.startsLocal, today)}
            </span>
          )}
          {project && (
            <Link
              to={`/projects/${project.id}`}
              className="inline-flex items-center gap-1.5 text-ui text-muted hover:text-ink max-lg:tap"
            >
              <ProjectSquare project={project} />
              {project.name}
            </Link>
          )}
          <ReminderChip thing={{ type: 'meeting', id: m.meetingId, title: m.title }} />
        </div>
      </div>
      {join && (
        <a href={join} target="_blank" rel="noreferrer" className={BUTTON.primary}>
          <JoinIcon size={16} aria-hidden="true" />
          Join
        </a>
      )}
      <div className="relative">
        {m.rrule ? (
          <button
            type="button"
            aria-expanded={asking}
            onClick={() => setAsking(!asking)}
            className={BUTTON.secondary}
          >
            <EditIcon size={16} aria-hidden="true" />
            Edit
          </button>
        ) : (
          <Link to={editTo(m, 'all')} className={BUTTON.secondary}>
            <EditIcon size={16} aria-hidden="true" />
            Edit
          </Link>
        )}
        {asking && (
          <ScopeChoice
            meeting={m}
            firstDay={firstDay}
            onPick={(scope) => navigate(editTo(m, scope))}
            onCancel={() => setAsking(false)}
          />
        )}
      </div>
      <MeetingMore
        meeting={m}
        onGone={(scope, last) => {
          // One cancelled: its own address says so, with the way to take it back.
          if (scope === 'one') navigate(occurrenceTo(m), { replace: true })
          else navigate(last ? occurrenceTo(last) : `/${MEETINGS_ID}`, { replace: true })
        }}
      />
    </div>
  )
}

/** When (on your clock, then on each other clock in the room), where, and who. */
function Profile({ meeting: m }: { meeting: MeetingOccurrence }) {
  const zone = useTimeZone()
  const people = usePeople()
  const start = new Date(m.startsAt)
  const end = new Date(m.endsAt)
  const span = (z: string) => `${clockTime(start, z)} to ${clockTime(end, z)}`
  // Each other zone someone in it keeps time in, and whose it is.
  const elsewhere = new Map<string, string[]>()
  for (const a of m.attendees) {
    const p = people.data?.find((x) => x.id === a.id)
    if (p?.timeZone && p.timeZone !== zone)
      elsewhere.set(p.timeZone, [...(elsewhere.get(p.timeZone) ?? []), p.givenName])
  }
  const link = joinLink(m.joinUrl, m.location)
  return (
    <aside
      aria-label="Profile"
      className="flex flex-col gap-5 rounded-container border border-line bg-panel p-4"
    >
      <Section title="When" icon={DurationIcon}>
        <div className="flex flex-col gap-2.5 pl-6">
          <Clock span={span(zone)} where={zone} />
          {[...elsewhere].map(([z, names]) => (
            <Clock
              key={z}
              span={span(z)}
              where={`${z.split('/').pop()!.replace(/_/g, ' ')}, for ${names.join(', ')}`}
            />
          ))}
        </div>
      </Section>
      {(m.location || link) && (
        <Section title="Where" icon={PlacesIcon}>
          <div className="flex flex-col gap-1 pl-6 text-ui">
            {m.location && (!link || meetingLink(m.location) !== link) && (
              <span className="break-words text-ink">{m.location}</span>
            )}
            {link && (
              <a
                href={link}
                target="_blank"
                rel="noreferrer"
                className="truncate text-ink hover:underline max-lg:tap"
              >
                {link.replace(/^https?:\/\//i, '')}
              </a>
            )}
          </div>
        </Section>
      )}
      <Attending meeting={m} />
    </aside>
  )
}

function Clock({ span, where }: { span: string; where: string }) {
  return (
    <span className="flex flex-col">
      <span className="font-mono text-ui text-ink tabular-nums">{span}</span>
      <span className="text-meta text-muted">{where}</span>
    </span>
  )
}

function Section({
  title,
  icon: Icon,
  children,
}: {
  title: string
  icon: IconComponent
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2.5">
      <h2 className="flex items-center gap-2 text-ui font-medium text-ink">
        <Icon size={16} aria-hidden="true" className="text-muted" />
        {title}
      </h2>
      {children}
    </section>
  )
}
