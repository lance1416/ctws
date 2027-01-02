import { space } from '../../platform/http/space'
import { KIND_ICON, PLACE_ICON, type IconComponent, type Kind } from '../../platform/ui/icons'

/**
 * The icon bar's entries, in its order: the pages that cut across every kind, then one entry per
 * kind. A kind's icon wears the kind's colour; a page's is grey. Adding a kind is one more row
 * here.
 */
export type Place = {
  id: string
  label: string
  /** The module's root: its overview, with its sidebar. */
  to: string
  icon: IconComponent
  /** The kind this module holds, or null for a page across kinds. */
  kind: Kind | null
  /** The key after `G` that comes here. */
  key: string
  /** A team has it too. */
  inTeams?: true
}

const ALL: readonly Place[] = [
  {
    id: 'workbench',
    label: 'Workbench',
    to: '/',
    icon: PLACE_ICON.workbench,
    kind: null,
    key: 'w',
    inTeams: true,
  },
  {
    id: 'today',
    label: 'Today',
    to: '/today',
    icon: PLACE_ICON.today,
    kind: null,
    key: 't',
    inTeams: true,
  },
  {
    id: 'calendar',
    label: 'Calendar',
    to: '/calendar',
    icon: PLACE_ICON.calendar,
    kind: null,
    key: 'c',
    inTeams: true,
  },
  { id: 'review', label: 'Review', to: '/review', icon: PLACE_ICON.review, kind: null, key: 'v' },
  {
    id: 'tasks',
    label: 'Tasks',
    to: '/tasks',
    icon: KIND_ICON.task,
    kind: 'task',
    key: 'k',
    inTeams: true,
  },
  {
    id: 'projects',
    label: 'Projects',
    to: '/projects',
    icon: KIND_ICON.project,
    kind: 'project',
    key: 'p',
    inTeams: true,
  },
  {
    id: 'people',
    label: 'People',
    to: '/people',
    icon: KIND_ICON.person,
    kind: 'person',
    key: 'e',
  },
  {
    id: 'organisations',
    label: 'Organisations',
    to: '/organisations',
    icon: KIND_ICON.organisation,
    kind: 'organisation',
    key: 'o',
  },
  {
    id: 'meetings',
    label: 'Meetings',
    to: '/meetings',
    icon: KIND_ICON.meeting,
    kind: 'meeting',
    key: 'm',
    inTeams: true,
  },
  {
    id: 'communication',
    label: 'Communication',
    to: '/communication',
    icon: KIND_ICON.communication,
    kind: 'communication',
    key: 'x',
  },
  {
    id: 'reading',
    label: 'Reading',
    to: '/reading',
    icon: KIND_ICON.reading,
    kind: 'reading',
    key: 'r',
  },
  {
    id: 'notes',
    label: 'Notes',
    to: '/notes',
    icon: KIND_ICON.note,
    kind: 'note',
    key: 'n',
    inTeams: true,
  },
]

export const placesFor = (isTeam: boolean): readonly Place[] =>
  isTeam ? ALL.filter((p) => p.inTeams) : ALL

/** Those of the workspace that this page is of. */
export const PLACES = placesFor(space.team !== null)

/** How many entries come before the line across the bar. */
export const PAGES_BEFORE_THE_LINE = PLACES.filter((p) => p.kind === null).length

/** The kind that has a tab of its own on a phone: a team has no People. */
export const KIND_TAB = space.team ? 'tasks' : 'people'

/** The place a path is in: the one whose root it is under, the Workbench only at the root. */
export function placeOf(pathname: string): Place | null {
  return (
    PLACES.find((p) =>
      p.to === '/' ? pathname === '/' : pathname === p.to || pathname.startsWith(`${p.to}/`),
    ) ?? null
  )
}
