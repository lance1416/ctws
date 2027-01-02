import type { MeetingOccurrence, PersonId, ProjectId } from '@ctws/contracts'
import { cityOf, clockTime } from '@ctws/core/clock'
import { addDays, daysBetween } from '@ctws/core/day'
import { useMutation, useQuery } from '@tanstack/react-query'
import { useRef, type ComponentProps, type ReactNode } from 'react'
import { sameJson } from '../../../platform/forms/kept'
import { useValueInPlace, type ValueInPlace } from '../../../platform/forms/useValueInPlace'
import { ValueBox } from '../../../platform/forms/ValueBox'
import { space } from '../../../platform/http/space'
import { weekdayDay } from '../../../platform/time/dates'
import {
  TimeIcon,
  KIND_ICON,
  WebAddressIcon,
  PLACE_ICON,
  PlacesIcon,
  RepeatIcon,
  TeamIcon,
} from '../../../platform/ui/icons'
import { useUndo } from '../../../platform/ui/undo'
import { useAccountToday, useTimeZone } from '../../../shell/auth'
import { DayMenu } from '../../../shell/dates'
import { ThingName } from '../../../shell/inspector'
import { ProjectPicker, ProjectSquare, useEveryProject } from '../../../shell/projects'
import { inWords, saidOf, type Values } from '../../../shell/thing'
import { usePeople } from '../../people'
import {
  type EditScope,
  followStart,
  meetingKeys,
  readOccurrence,
  seriesWords,
  seriesEndQuery,
  withUntil,
} from '../api'
import { Attending } from '../components/Attending'
import { MembersAttend, MembersBox } from '../components/MembersBox'
import { AttendingBox } from '../components/AttendingBox'
import { RepeatBox } from '../components/RepeatBox'
import { TimeBox } from '../components/TimeBox'
import {
  changeAtOnce,
  changeInTurn,
  type FieldsChange,
  membersChange,
  peopleChange,
  takeBackInTurn,
} from '../logic/changeMeeting'
import { dayOf } from '../logic/dayOf'
import { lasted } from '../../../platform/time/lengths'
import { meetingLink, placeText } from '../logic/meetingPlace'
import { useGoToMeeting } from './useGoToMeeting'
import { type MeetingForm, type MeetingMembers, meetingValues } from './useMeetingForm'
import { useMembersWords } from './useMembersWords'
import { type AskScope, useScope } from './useScope'

type Fields = ComponentProps<typeof Values>['fields']

/**
 * What a meeting's page says of it, each value changed there. `question` is what a change of a
 * repeating one asks first: which of its meetings it is for.
 */
export function useMeetingValues(m: MeetingOccurrence): {
  name: ValueInPlace<string>
  /** When and where. */
  first: Fields
  /** The rest of them. */
  rest: Fields
  description: ValueInPlace<string>
  question: ReactNode
} {
  const today = useAccountToday()
  const zone = useTimeZone()
  const people = usePeople().data
  const projects = useEveryProject().data
  const ends = useQuery({ ...seriesEndQuery(m.meetingId), enabled: m.rrule !== null }).data
  const { ask, question } = useScope(m)
  const is = meetingValues(m)
  const clock = is.startsLocal.slice(11)
  // Of this date alone, which another date of the series does not share. A meeting that does not
  // repeat is named by when it is, which a change of it changes.
  const ofDate = (id: string) => (m.rrule === null ? id : `${m.recurrenceId}:${id}`)

  const name = useOne(m, ask, {
    id: 'title',
    is: is.title,
    change: (title) => () => ({ title }),
    says: () => 'Renamed',
  })
  const day = useOne(m, ask, {
    id: ofDate('day'),
    is: dayOf(m, zone),
    change: (next, was) => (now) => {
      const [day, at] = now.startsLocal.split('T') as [string, string]
      // The day as it reads here may not be the one on the meeting's own clock.
      const startsLocal = `${addDays(day, daysBetween(was, next))}T${at}`
      return { startsLocal, rule: followStart(now.rule, startsLocal) }
    },
    says: () => 'Day changed',
    canBeOne: true,
  })
  const time = useOne(m, ask, {
    id: ofDate('time'),
    is: { clock, timeZone: is.timeZone, durationMinutes: is.durationMinutes },
    change:
      ({ clock: at, ...rest }) =>
      (now) => ({ ...rest, startsLocal: `${now.startsLocal.slice(0, 10)}T${at}` }),
    says: () => 'Time changed',
    canBeOne: (next) => next.timeZone === is.timeZone,
  })
  const repeats = { rule: is.rule, until: is.until }
  const repeat = useOne(m, ask, {
    id: 'repeat',
    is: repeats,
    change: (next) => () => next,
    says: (was, next) => saidOf('Repeat')(was.rule, next.rule),
  })
  const where = useOne(m, ask, {
    id: 'where',
    is: is.location,
    change: (location) => () => ({ location }),
    says: (was, next) => saidOf('Place')(was || null, next || null),
  })
  const link = useOne(m, ask, {
    id: 'link',
    is: is.joinUrl ?? '',
    change: (joinUrl) => () => ({ joinUrl }),
    says: (was, next) => saidOf('Link')(was || null, next || null),
  })
  const project = useOne<ProjectId | null>(m, ask, {
    id: 'project',
    is: is.projectId,
    change: (projectId) => () => ({ projectId }),
    says: saidOf('Project'),
  })
  const attending = useOne<PersonId[]>(m, ask, {
    id: 'attending',
    is: is.attendeeIds,
    change: peopleChange,
    says: () => 'People changed',
  })
  const members = useOne<MeetingMembers>(m, ask, {
    id: 'members',
    is: is.members ?? 'team',
    change: membersChange,
    says: () => 'People changed',
  })
  const membersWords = useMembersWords(m.members?.people)
  const description = useOne(m, ask, {
    id: 'description',
    is: is.note,
    change: (note) => () => ({ note }),
    says: (was, next) => saidOf('Description')(was || null, next || null),
    read: async () => {
      const now = await readOccurrence(m.meetingId, m.recurrenceId)
      return now && { value: meetingValues(now).note }
    },
  })

  const span = (z: string) =>
    `${clockTime(new Date(m.startsAt), z)} to ${clockTime(new Date(m.endsAt), z)}`
  // Each other clock in the room, and whose it is; then the meeting's own.
  const elsewhere = new Map<string, string[]>()
  for (const a of m.attendees) {
    const p = people?.find((x) => x.id === a.id)
    if (p?.timeZone && p.timeZone !== zone)
      elsewhere.set(p.timeZone, [...(elsewhere.get(p.timeZone) ?? []), p.givenName])
  }
  if (m.timeZone !== zone && !elsewhere.has(m.timeZone)) elsewhere.set(m.timeZone, [])
  const otherClocks = [...elsewhere].map(
    ([z, names]) =>
      `${span(z)} in ${cityOf(z)}${names.length > 0 ? `, for ${names.join(', ')}` : ''}`,
  )
  const nameOfPerson = (id: string) =>
    m.attendees.find((a) => a.id === id)?.name ?? people?.find((p) => p.id === id)?.name ?? ''
  const nameOfProject = (id: string | null) =>
    id === null ? 'no project' : (projects?.find((p) => p.id === id)?.name ?? 'another project')
  const of = projects?.find((p) => p.id === project.shown)
  const everyWhile = ({ rule, until }: Pick<MeetingForm, 'rule' | 'until'>) =>
    rule === null
      ? 'Does not repeat'
      : seriesWords(withUntil(rule, ends?.next ? ends.day : until), today)

  return {
    name,
    first: [
      {
        id: 'day',
        label: 'Day',
        icon: PLACE_ICON.calendar,
        says: weekdayDay(day.shown, today),
        saving: day.saving,
        notSaved: inWords(day, (v) => weekdayDay(v, today)),
        box: (box) => (
          <DayMenu
            name="Day"
            value={day.shown}
            today={today}
            startOpen
            clearable={false}
            onClose={() => box.done(true)}
            onChange={(next) => next && day.save(next.day)}
          >
            {weekdayDay(day.shown, today)}
          </DayMenu>
        ),
      },
      {
        id: 'time',
        label: 'Time',
        icon: TimeIcon,
        // On its way, by the clock it was set on; the others follow once it is saved.
        says: time.shown.clock === clock ? span(zone) : time.shown.clock,
        under: [`${lasted(time.shown.durationMinutes)}, ${zone}`, ...otherClocks],
        saving: time.saving,
        notSaved: inWords(time, (v) => `${v.clock}, ${lasted(v.durationMinutes)}`),
        box: (box) => <TimeBox box={box} start={time.start} onSet={time.save} />,
      },
      {
        id: 'where',
        label: 'Where',
        icon: PlacesIcon,
        says: where.shown ? placeText(where.shown) : null,
        href: meetingLink(where.shown),
        saving: where.saving,
        notSaved: inWords(where, (v) => v || 'no place'),
        box: (box) => (
          <ValueBox
            {...box}
            start={where.start}
            placeholder="A room, an address, or a link"
            onSave={(typed, going) => where.save(typed.trim(), going)}
          />
        ),
      },
      // A link kept beside a place of its own; else the place is the link.
      ...(is.joinUrl !== null || link.notSaved
        ? [
            {
              id: 'link',
              label: 'Link',
              icon: WebAddressIcon,
              says: link.shown ? placeText(link.shown) : null,
              href: meetingLink(link.shown),
              saving: link.saving,
              notSaved: inWords(link, (v) => v || 'no link'),
              box: (box) => (
                <ValueBox
                  {...box}
                  start={link.start}
                  inputMode="url"
                  placeholder="meet.example.com/room"
                  onSave={(typed, going) => link.save(typed.trim(), going)}
                />
              ),
            } satisfies Fields[number],
          ]
        : []),
    ],
    rest: [
      {
        id: 'repeat',
        label: 'Repeat',
        icon: RepeatIcon,
        says:
          repeat.shown.rule === null
            ? null
            : sameJson(repeat.shown, repeats)
              ? seriesWords(withUntil(repeat.shown.rule, ends?.day ?? null), today)
              : everyWhile(repeat.shown),
        saving: repeat.saving,
        notSaved: inWords(repeat, everyWhile),
        box: (box) => (
          <RepeatBox
            box={box}
            startsLocal={is.startsLocal}
            start={repeat.start}
            goesOn={ends?.next ? { from: ends.next, ends: ends.day } : undefined}
            onSet={repeat.save}
          />
        ),
      },
      {
        id: 'project',
        label: 'Project',
        icon: KIND_ICON.project,
        says: project.shown && nameOfProject(project.shown),
        shows: of && (
          <span className="flex min-w-0 items-start gap-2">
            <ProjectSquare project={of} />
            <ThingName type="project" id={of.id}>
              {of.name}
            </ThingName>
          </span>
        ),
        saving: project.saving,
        notSaved: inWords(project, nameOfProject),
        box: (box) => (
          <ProjectPicker
            value={project.shown}
            none="No project"
            startOpen
            onClose={() => box.done(true)}
            onPick={(next) => project.save(next)}
          />
        ),
      },
      space.team && m.members
        ? {
            id: 'attending',
            label: 'Attending',
            icon: TeamIcon,
            says: membersWords(members.shown),
            ...(!members.saving && { shows: <MembersAttend members={m.members} /> }),
            saving: members.saving,
            notSaved: inWords(members, membersWords),
            box: (box) => (
              <MembersBox box={box} team={space.team!} start={members.start} onSet={members.save} />
            ),
          }
        : {
            id: 'attending',
            label: 'Attending',
            icon: KIND_ICON.person,
            says: [...attending.shown.map(nameOfPerson), 'You'].join(', '),
            shows: <Attending meeting={m} />,
            saving: attending.saving,
            notSaved: inWords(attending, (v) =>
              v.length === 0 ? 'only you' : v.map(nameOfPerson).join(', '),
            ),
            box: (box) => <AttendingBox box={box} start={attending.start} onSet={attending.save} />,
          },
    ],
    description,
    question,
  }
}

/**
 * One value of a meeting, saved once it is known which of its meetings it is for, and said at the
 * foot with Undo. Left before that is answered, it is kept as not saved, and trying again asks.
 */
function useOne<V>(
  m: MeetingOccurrence,
  ask: AskScope,
  {
    id,
    is,
    change,
    says,
    canBeOne = false,
    read,
  }: {
    id: string
    is: V
    change: (next: V, was: V) => FieldsChange
    says: (was: V, next: V) => string
    /** One date of a series can have its own. */
    canBeOne?: boolean | ((next: V) => boolean)
    /** A long text as it is now: `useValueInPlace`. */
    read?: () => Promise<{ value: V } | null>
  },
): ValueInPlace<V> {
  const say = useUndo()
  const go = useGoToMeeting()
  const scope = useRef<EditScope | null>(null)
  const takeBack = useMutation({
    // Followed before the lists are read again: its address may be another once more.
    mutationFn: async (back: () => ReturnType<typeof takeBackInTurn>) => {
      const { from, now } = await back()
      go(from, now)
    },
    meta: { changes: ['meeting'], awaits: [meetingKeys.all], ownsError: true },
  })
  const value = useValueInPlace<V>({
    key: `meeting:${m.meetingId}:${id}`,
    name: m.title,
    is,
    ...(read ? { read } : {}),
    write: async (next, going, was) => {
      const reach = m.rrule === null ? 'all' : scope.current
      scope.current = null
      if (!reach) throw new Error('Which of its meetings it is for was not answered.')
      if (going) return changeAtOnce(m, id, change(next, was), reach)
      const done = await changeInTurn(m, id, change(next, was), reach)
      go(done.from, done.now)
      say.offer({
        said: says(was, next),
        undo: () => takeBack.mutateAsync(() => takeBackInTurn(done, id, change(was, next))),
      })
    },
    meta: { changes: ['meeting'], awaits: [meetingKeys.all] },
  })
  const save = (next: V, going = false, from?: V) => {
    if (m.rrule === null || sameJson(next, is)) return value.save(next, going, from)
    const keep = () => value.save(next, false, from)
    if (going) return keep()
    ask({
      canBeOne: typeof canBeOne === 'function' ? canBeOne(next) : canBeOne,
      change: change(next, is),
      pick: (reach) => {
        scope.current = reach
        value.save(next, false, from)
      },
      keep,
    })
  }
  const { notSaved } = value
  return {
    ...value,
    save,
    notSaved: notSaved && {
      ...notSaved,
      onRetry: notSaved.onRetry && (() => save(notSaved.words)),
    },
  }
}
