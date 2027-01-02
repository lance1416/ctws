import type { FormSpec } from '../../../platform/forms/kept'
import { shortDay } from '../../../platform/time/dates'
import { useAccountToday } from '../../../shell/auth'
import { useEveryProject } from '../../../shell/projects'
import { useMembersWords } from '../hooks/useMembersWords'
import { usePeople } from '../../people'
import { repeatLabel, withUntil } from '../api'
import type { MeetingForm } from '../hooks/useMeetingForm'
import { cityAndZone } from '../logic/timeZones'
import { lasted } from '../../../platform/time/lengths'

/** The ids of the form's fields. */
const FIELD_ID = {
  title: 'm-title',
  start: 'm-start',
  zone: 'm-zone',
  length: 'm-length',
  repeats: 'm-repeats',
  project: 'm-project',
  place: 'm-place',
  attendees: 'm-attendees',
  note: 'm-note',
}

const sorted = (members: MeetingForm['members']) =>
  members === 'team' ? members : [...(members ?? [])].sort().join()

/** A meeting's form field by field, and how each value reads. */
export function useMeetingSpec(): FormSpec<MeetingForm> {
  const today = useAccountToday()
  const people = usePeople().data
  const projects = useEveryProject().data
  const membersWords = useMembersWords()
  return {
    // Whatever the order they were picked in.
    same: {
      attendeeIds: (a, b) => [...a].sort().join() === [...b].sort().join(),
      members: (a, b) => sorted(a) === sorted(b),
    },
    fields: [
      { label: 'Title', keys: ['title'], says: (v) => v.title, at: FIELD_ID.title },
      {
        label: 'Start',
        keys: ['startsLocal'],
        says: ({ startsLocal: at }) => `${shortDay(at.slice(0, 10), today)} ${at.slice(11, 16)}`,
        at: FIELD_ID.start,
      },
      {
        label: 'Time zone',
        keys: ['timeZone'],
        says: (v) => cityAndZone(new Date(`${v.startsLocal}Z`), v.timeZone),
        at: FIELD_ID.zone,
      },
      {
        label: 'Length',
        keys: ['durationMinutes'],
        says: (v) => lasted(v.durationMinutes),
        at: FIELD_ID.length,
      },
      {
        label: 'Repeats',
        keys: ['rule', 'until'],
        says: (v) => repeatLabel(v.rule && withUntil(v.rule, v.until), v.startsLocal, today),
        at: FIELD_ID.repeats,
      },
      {
        label: 'Projects',
        keys: ['projectId'],
        says: (v) => projects?.find((p) => p.id === v.projectId)?.name ?? '',
        at: FIELD_ID.project,
      },
      {
        // The place and the link share one field, or are two, by what the other is.
        label: 'Location',
        keys: ['location', 'joinUrl'],
        says: (v) => [v.location, v.joinUrl].filter(Boolean).join('\n'),
        at: FIELD_ID.place,
      },
      {
        label: 'Attending',
        keys: ['attendeeIds', 'members'],
        says: (v) =>
          v.members
            ? membersWords(v.members)
            : v.attendeeIds
                .flatMap((id) => people?.find((p) => p.id === id)?.name ?? [])
                .join('\n'),
        at: FIELD_ID.attendees,
      },
      { label: 'Description', keys: ['note'], says: (v) => v.note, at: FIELD_ID.note },
    ],
  }
}
