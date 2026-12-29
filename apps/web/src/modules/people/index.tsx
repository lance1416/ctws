import { lazyPage } from '../../platform/ui/lazyPage'
import { Navigate } from 'react-router-dom'
import { PersonNarrow } from './components/PersonNarrow'
import { KIND_ICON } from '../../platform/ui/icons'
import { thingPage, topPage } from '../../shell/layout'
import type { WorkspaceModule } from '../../shell/contract'
import { useProjectPeople } from './hooks/projectThings'
import {
  birthdayCalendarQuery,
  birthdaysQuery,
  getInTouchQuery,
  peopleKeys,
  peopleQuery,
  quickPerson,
} from './api'
import { UpcomingBirthdays } from './widgets/UpcomingBirthdays'
import { NextBirthdayLine, PeopleCount } from './components/PeopleKind'
import { BirthdaysPhone, BirthdaysToday } from './components/BirthdaysToday'
import { getInTouchList, GetInTouchPhone, GetInTouchToday } from './components/GetInTouch'
import { NewPerson } from './components/NewPerson'
import { PersonFact, PersonMark, PersonMentionMark } from './components/PersonFacts'
import { useBirthdayEntries } from './hooks/contributions'
import { describePersonChange } from './logic/describeChange'
import { PEOPLE_ID } from './logic/id'
import { narrowingOf } from './logic/narrowing'
import { PeopleSidebar } from './components/PeopleSidebar'
import { Person, PersonEdit, PersonNew } from './pages/Person'
import { personProjectsList } from './components/PersonProjects'
import { prefetchPerson } from './pages/PersonPage'
import { useAnyPerson } from './hooks/useAnyPerson'
const People = lazyPage(() => import('./pages/People').then((m) => m.People))

// For other modules: a meeting picks its attendees from this list.
export { createPerson, patchPerson } from './api'
export { usePeople } from './hooks/usePeople'
/** What says when you were last in touch, and who is due: a message logged changes it. */
export const touchKey = peopleKeys.touch

/**
 * People, with Birthdays as a tab, search, birthday calendar entries and a birthday card.
 * No capture rule: a pasted address is likelier a note about someone than a person to file.
 * No project-page block: people reach a project as edges, which the shell draws for every kind.
 */
const PAGE = topPage('People')
/** One of them, under its kind in the breadcrumbs. */
const THING = thingPage('People', '/people')

export const peopleModule: WorkspaceModule = {
  id: PEOPLE_ID,
  label: 'People',
  // Birthdays is a view of people, so it is a tab on their page and not a second entry here.
  kind: {
    label: 'People',
    to: `/${PEOPLE_ID}`,
    Count: PeopleCount,
    Status: NextBirthdayLine,
    List: PeopleSidebar,
    chord: 'people',
    order: 20,
  },
  routes: [
    { index: true, element: <People />, handle: PAGE },
    // Birthdays is a filter of the list now, not a page: an old address lands there.
    { path: 'birthdays', element: <Navigate to="/people?birthday=soon" replace /> },
    // Before `:id`, which would take `new` for an id.
    { path: 'new', element: <PersonNew />, handle: { ...PAGE, title: 'New person' } },
    { path: ':id', element: <Person />, handle: { ...THING, prefetch: prefetchPerson } },
    { path: ':id/edit', element: <PersonEdit />, handle: { ...PAGE, title: 'Edit person' } },
  ],
  calendar: {
    label: 'Birthdays',
    useEntries: useBirthdayEntries,
    prefetch: (qc, range) => void qc.prefetchQuery(birthdayCalendarQuery(range)),
    // The name only; the day itself says the age it turns, when the year is known.
    show: (e) => ({ to: `/people/${e.id}`, label: 'Birthday' }),
  },
  widgets: [{ place: 'birthdays', Component: UpcomingBirthdays }],
  weekCounts: [{ key: 'peopleAdded', label: 'People added', icon: KIND_ICON.person, order: 60 }],
  creates: [{ kind: 'person', key: 'p', label: 'Person', Dialog: NewPerson, quick: quickPerson }],
  firstStep: {
    kind: 'person',
    title: 'New person',
    words: 'Someone you want to keep in touch with',
    order: 20,
    useAny: useAnyPerson,
  },
  chords: [
    {
      id: 'people',
      key: 'e',
      label: 'People',
      resolve: () => `/${PEOPLE_ID}`,
      order: 30,
    },
  ],
  today: [
    {
      id: 'get-in-touch',
      title: 'Get in touch',
      // After Reminders, the shell's.
      order: 16,
      Block: GetInTouchToday,
      Phone: GetInTouchPhone,
      prefetch: (qc, today) => void qc.prefetchQuery(getInTouchQuery(today)),
      key: (today) => getInTouchQuery(today).queryKey,
    },
    {
      id: 'birthdays',
      title: 'Birthdays',
      order: 40,
      Block: BirthdaysToday,
      Phone: BirthdaysPhone,
      prefetch: (qc) => void qc.prefetchQuery(birthdaysQuery()),
      key: () => birthdaysQuery().queryKey,
    },
  ],
  // A project's page lists the people on it.
  project: {
    Things: {
      kind: 'person',
      useThings: useProjectPeople,
      prefetch: (qc) => void qc.prefetchQuery(peopleQuery()),
    },
  },
  lists: [getInTouchList, personProjectsList],
  relations: [
    {
      type: 'person',
      kind: 'Person',
      plural: 'People',
      to: (id) => `/${PEOPLE_ID}/${id}`,
      Mark: PersonMark,
      MentionMark: PersonMentionMark,
      Fact: PersonFact,
      describeChange: describePersonChange,
      Narrow: PersonNarrow,
      edit: (id, _at, params) => `/${PEOPLE_ID}/${id}/edit${narrowingOf(params)}`,
    },
  ],
  // A person names the projects they are on.
  reads: [
    { queryKey: peopleKeys.all, of: ['person', 'project'] },
    // A meeting held, or a message, is being in touch.
    { queryKey: peopleKeys.touch, of: ['meeting', 'communication'] },
    { queryKey: peopleKeys.rows, of: ['meeting', 'communication', 'organisation'] },
  ],
}
