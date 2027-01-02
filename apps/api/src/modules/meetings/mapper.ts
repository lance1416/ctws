import type { MeetingId, MeetingOccurrence, MeetingSeries } from '@ctws/contracts'
import type { OccurrenceRow, SeriesRow } from './queries'

export function toOccurrenceResponse(o: OccurrenceRow): MeetingOccurrence {
  return {
    meetingId: o.meetingId,
    recurrenceId: o.recurrenceId,
    title: o.title,
    startsLocal: o.startsLocal,
    timeZone: o.timeZone,
    durationMinutes: o.durationMinutes,
    startsAt: o.startsAt.toISOString(),
    endsAt: o.endsAt.toISOString(),
    rrule: o.rrule,
    overridden: o.overridden,
    location: o.location,
    joinUrl: o.joinUrl,
    note: o.note,
    projectId: o.projectId,
    projectName: o.projectName,
    attendees: o.attendees,
    members: o.members,
    madeBy: o.madeBy,
    changedBy: o.changedBy,
    createdAt: o.createdAt.toISOString(),
    updatedAt: o.updatedAt.toISOString(),
    deletedAttendees: o.deletedAttendees,
  }
}

export function toSeriesResponse(s: SeriesRow, parts: MeetingId[]): MeetingSeries {
  return {
    id: s.id,
    title: s.title,
    startsLocal: s.startsLocal,
    timeZone: s.timeZone,
    durationMinutes: s.durationMinutes,
    rrule: s.rrule,
    location: s.location,
    joinUrl: s.joinUrl,
    note: s.note,
    projectId: s.projectId,
    projectName: s.projectName,
    attendees: s.attendees,
    members: s.members,
    madeBy: s.madeBy,
    changedBy: s.changedBy,
    createdAt: s.createdAt.toISOString(),
    updatedAt: s.updatedAt.toISOString(),
    parts,
  }
}
