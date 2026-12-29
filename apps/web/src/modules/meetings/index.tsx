import { lazyPage } from '../../platform/ui/lazyPage'
import { thingPage, topPage } from '../../shell/layout'
import { KIND_ICON } from '../../platform/ui/icons'
import type { WorkspaceModule } from '../../shell/contract'
import { prefetchMeetingsWith, useMeetingsWith } from './hooks/personThings'
import { prefetchProjectMeetings, useProjectMeetings } from './hooks/projectThings'
import { endSeries, meetingCalendarQuery, meetingKeys, repeatingQuery } from './api'
import { CalendarOccurrence } from './components/OccurrencePane'
import { MeetingCount, NextMeetingLine } from './components/MeetingsKind'
import { useMeetingEntries } from './hooks/contributions'
import { MEETINGS_ID, occurrencePath } from './logic/id'
import { KIND_TEXT } from '../../platform/ui/kinds'
import { MeetingsHeld } from './components/MeetingsHeld'
import { MeetingNarrow } from './components/MeetingNarrow'
import { MeetingPanelMore } from './components/MeetingPanelMore'
import { MeetingFact } from './components/MeetingFact'
import { NewMeeting } from './components/NewMeeting'
import { MeetingsSidebar } from './components/MeetingsSidebar'
import { Meeting, MeetingEdit } from './pages/Meeting'
import { NextMeetings } from './widgets/NextMeetings'
const MeetingsOverview = lazyPage(() =>
  import('./pages/MeetingsOverview').then((m) => m.MeetingsOverview),
)

/**
 * No search provider: a meeting is found by its date, and a weekly title repeats many times over.
 */
const PAGE = topPage('Meetings')
/** One of them, under its kind in the breadcrumbs. */
const THING = thingPage('Meetings', '/meetings')

export const meetingModule: WorkspaceModule = {
  id: MEETINGS_ID,
  label: 'Meetings',
  kind: {
    label: 'Meetings',
    to: `/${MEETINGS_ID}`,
    Status: NextMeetingLine,
    Count: MeetingCount,
    List: MeetingsSidebar,
    chord: 'meetings',
    order: 30,
  },
  routes: [
    { index: true, element: <MeetingsOverview />, handle: PAGE },
    // One occurrence's page, `?at=` naming which; the series' next one without it.
    { path: ':id', element: <Meeting />, handle: THING },
    { path: ':id/edit', element: <MeetingEdit />, handle: { ...PAGE, title: 'Edit meeting' } },
  ],
  creates: [
    { kind: 'meeting', key: 'm', label: 'Meeting', Dialog: NewMeeting, joins: ['organisation'] },
  ],
  chords: [
    {
      id: 'meetings',
      key: 'm',
      label: 'Meetings',
      resolve: () => `/${MEETINGS_ID}`,
      order: 40,
    },
  ],
  calendar: {
    label: 'Meetings',
    useEntries: useMeetingEntries,
    prefetch: (qc, range) => void qc.prefetchQuery(meetingCalendarQuery(range)),
    // A meeting agreed elsewhere says where, and its time on that clock.
    // Its page is the occurrence's; clicked, it opens there in the inspector.
    show: (e) => ({
      to: occurrencePath(e.id, e.recurrenceId),
      label: e.zone ? `meeting · ${e.zone} ${e.zoneTime}` : 'Meetings',
    }),
    // The pane over the grid, for an address that still names one; nothing in the app links it.
    opens: {
      params: (e) => ({ meeting: e.id, at: e.recurrenceId ?? '' }),
      Pane: CalendarOccurrence,
    },
  },
  weekCounts: [
    {
      key: 'meetingsHeld',
      label: 'Meetings held',
      icon: KIND_ICON.meeting,
      order: 10,
      day: { tone: KIND_TEXT.meeting, List: MeetingsHeld },
    },
  ],
  widgets: [{ place: 'meetings', Component: NextMeetings }],
  project: {
    Things: {
      kind: 'meeting',
      useThings: useProjectMeetings,
      prefetch: (qc, _, today) => prefetchProjectMeetings(qc, today),
    },
    Repeats: { query: repeatingQuery, end: endSeries },
  },
  person: {
    Things: {
      kind: 'meeting',
      useThings: useMeetingsWith,
      prefetch: prefetchMeetingsWith,
    },
  },
  relations: [
    {
      type: 'meeting',
      kind: 'Meeting',
      plural: 'Meetings',
      to: (id) => `/${MEETINGS_ID}/${id}`,
      Fact: MeetingFact,
      Narrow: MeetingNarrow,
      More: MeetingPanelMore,
      // Its own page at the occurrence shown, whose Edit asks which ones a change touches.
      edit: (id, at) => `/${MEETINGS_ID}/${id}${at ? `?${new URLSearchParams({ at })}` : ''}`,
    },
  ],
  // An occurrence names its attendees and its project.
  reads: [
    { queryKey: meetingKeys.all, of: ['meeting', 'person', 'project'] },
    { queryKey: meetingKeys.contacts, of: ['meeting', 'communication', 'person'] },
  ],
}
