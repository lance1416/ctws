import { idFrom, meetingId, type MeetingOccurrence } from '@ctws/contracts'
import { avatarInitials, workplaceOf } from '@ctws/core'
import { clockTime } from '@ctws/core/clock'
import { useQuery } from '@tanstack/react-query'
import { isUnread } from '../../../platform/http/gone'
import { weekdayDay } from '../../../platform/time/dates'
import { Avatar } from '../../../platform/ui/Avatar'
import { BlockFailed } from '../../../platform/ui/Block'
import { BUTTON } from '../../../platform/ui/buttonStyles'
import { DurationIcon, JoinIcon, KIND_ICON, PlacesIcon } from '../../../platform/ui/icons'
import { KIND_ON_TINT, KIND_TEXT, KIND_TINT } from '../../../platform/ui/kinds'
import { NoteBody } from '../../../platform/notes/NoteBody'
import { initialsOf, useAccountToday, useMe, useTimeZone } from '../../../shell/auth'
import {
  InspectLink,
  NarrowBlocks,
  NarrowHead,
  NarrowRow,
  PropRow,
  PropRows,
  ThingName,
} from '../../../shell/inspector'
import { ProjectSquare, useEveryProject } from '../../../shell/projects'
import { Timeline } from '../../../shell/timeline'
import { usePeople } from '../../people'
import { earlierQuery, occurrenceQuery, seriesNotesQuery, seriesQuery } from '../api'
import { dayOf } from '../logic/dayOf'
import { MEETINGS_ID } from '../logic/id'
import { lengthLabel } from './MeetingControls'
import { ReminderChip } from '../../../shell/reminders'

/** A block's rows before its "All N". */
const SHOWN = 5

const pageOf = (m: MeetingOccurrence) =>
  `/${MEETINGS_ID}/${m.meetingId}?${new URLSearchParams({ at: m.recurrenceId })}`

/** A meeting in the inspector. */
export function MeetingNarrow({ id, at }: { id: string; at?: string | undefined }) {
  const today = useAccountToday()
  const zone = useTimeZone()
  // The occurrence clicked, when one was; else the series' next, or its latest.
  const one = useQuery({ ...occurrenceQuery(idFrom(meetingId, id), at ?? ''), enabled: !!at })
  const next = useQuery({ ...seriesQuery(idFrom(meetingId, id), today), enabled: !at })
  const found = at ? one : next
  const people = usePeople()
  const me = useMe().data
  const projects = useEveryProject()
  const m = found.data
  // The meeting found may be of a later part of the series than the one named.
  const part = m?.meetingId ?? idFrom(meetingId, id)
  const notes = useQuery({ ...seriesNotesQuery(part), enabled: !!m })
  const earlier = useQuery({
    ...earlierQuery(part, m ? dayOf(m, zone) : today),
    enabled: !!m?.rrule,
  })
  if (found.isSuccess && !m)
    return <p className="p-4 text-ui text-muted">This meeting is not here any more.</p>
  if (!m)
    return found.isError ? (
      <BlockFailed what="meeting" onRetry={() => void found.refetch()} />
    ) : null
  const project = m.projectId ? projects.data?.find((p) => p.id === m.projectId) : null
  const starts = new Date(m.startsAt)
  const note = notes.data?.find((n) => n.anchor?.occurrenceId === m.recurrenceId) ?? null
  const before = earlier.data ?? []
  const workplace = (personId: string) => {
    const person = people.data?.find((p) => p.id === personId)
    return person && workplaceOf(person)
  }

  return (
    <>
      <NarrowHead
        mark={<KIND_ICON.meeting size={20} aria-hidden="true" className={KIND_TEXT.meeting} />}
        title={m.title}
        tags={
          <>
            <span
              className={`inline-flex h-5.5 items-center rounded-small px-2 font-medium ${KIND_TINT.meeting} ${KIND_ON_TINT.meeting}`}
            >
              {weekdayDay(dayOf(m, zone), today)}
            </span>
            {project && (
              <span className="flex items-center gap-1.5 text-muted">
                <ProjectSquare project={project} />
                <ThingName type="project" id={project.id}>
                  {project.name}
                </ThingName>
              </span>
            )}
            <ReminderChip thing={{ type: 'meeting', id, title: m.title }} />
          </>
        }
      />
      <PropRows>
        <PropRow icon={DurationIcon} label="When">
          <span className="font-mono tabular-nums">
            {clockTime(starts, zone)}–{clockTime(new Date(m.endsAt), zone)}
          </span>{' '}
          <span className="text-muted">{lengthLabel(m.durationMinutes)}</span>
        </PropRow>
        <PropRow
          icon={PlacesIcon}
          label="Where"
          action={
            m.joinUrl && (
              <a
                href={m.joinUrl}
                target="_blank"
                rel="noreferrer noopener"
                aria-label={`Join ${m.title}`}
                className={`${BUTTON.small} h-7 px-2.5 text-meta`}
              >
                <JoinIcon size={14} aria-hidden="true" />
                Join
              </a>
            )
          }
        >
          {m.location}
        </PropRow>
      </PropRows>
      <NarrowBlocks
        blocks={[
          {
            key: 'attending',
            title: 'Attending',
            count: m.attendees.length + 1,
            all:
              m.attendees.length + 1 > SHOWN
                ? { label: `All ${m.attendees.length + 1}`, to: pageOf(m) }
                : null,
            body: (
              <ul className="flex flex-col">
                {m.attendees.slice(0, SHOWN - 1).map((a) => {
                  const person = people.data?.find((p) => p.id === a.id)
                  return (
                    <NarrowRow
                      key={a.id}
                      mark={
                        <Avatar
                          initials={person ? avatarInitials(person) : null}
                          photo={a.avatarId}
                        />
                      }
                      thing={{ type: 'person', id: a.id }}
                      to={`/people/${a.id}`}
                      title={a.name}
                      fact={workplace(a.id)}
                    />
                  )
                })}
                <li className="grid min-h-8 grid-cols-[20px_minmax(0,1fr)] items-center gap-x-2.5 text-ui text-ink">
                  <Avatar initials={me ? initialsOf(me) : null} photo={me?.avatarId ?? null} />
                  You
                </li>
              </ul>
            ),
          },
          !!m.note && {
            key: 'description',
            title: 'Description',
            body: <p className="text-ui break-words whitespace-pre-wrap text-ink">{m.note}</p>,
          },
          {
            key: 'notes',
            title: 'Notes',
            empty: notes.isSuccess && !note ? 'No notes yet.' : null,
            body: isUnread(notes) ? (
              <BlockFailed what="notes" onRetry={() => void notes.refetch()} />
            ) : (
              note && (
                <div className="line-clamp-6 text-ui">
                  <NoteBody source={note.body} />
                </div>
              )
            ),
          },
          !!m.rrule &&
            isUnread(earlier) && {
              key: 'earlier',
              title: 'Earlier in this series',
              body: <BlockFailed what="earlier meetings" onRetry={() => void earlier.refetch()} />,
            },
          !!m.rrule &&
            earlier.isSuccess && {
              key: 'earlier',
              title: 'Earlier in this series',
              count: before.length,
              empty: before.length === 0 ? 'None before this one.' : null,
              all: before.length > SHOWN ? { label: `All ${before.length}`, to: pageOf(m) } : null,
              body: (
                <ul className="flex flex-col">
                  {before.slice(0, SHOWN).map((o) => (
                    <li
                      key={`${o.meetingId}@${o.recurrenceId}`}
                      className="grid min-h-8 grid-cols-[20px_minmax(0,1fr)_auto] items-center gap-x-2.5"
                    >
                      <KIND_ICON.note size={14} aria-hidden="true" className={KIND_TEXT.note} />
                      <InspectLink
                        thing={{ type: 'meeting', id: o.meetingId, at: o.recurrenceId }}
                        to={pageOf(o)}
                        className="min-w-0 truncate text-ui text-ink hover:underline"
                      >
                        {o.title}
                      </InspectLink>
                      <span className="font-mono text-meta text-muted tabular-nums">
                        {weekdayDay(dayOf(o, zone), today)}
                      </span>
                    </li>
                  ))}
                </ul>
              ),
            },
          {
            key: 'timeline',
            title: 'Timeline',
            last: true,
            body: (
              <Timeline
                of={{ type: 'meeting', id: m.meetingId }}
                last={5}
                everything={{ label: `Everything with ${m.title}`, to: pageOf(m) }}
              />
            ),
          },
        ]}
      />
    </>
  )
}
