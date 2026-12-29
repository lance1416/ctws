import { lazyPage } from '../../platform/ui/lazyPage'
import { thingPage, topPage } from '../../shell/layout'
import { OrganisationPanelMore } from './components/OrganisationMore'
import { OrganisationNarrow } from './components/OrganisationNarrow'
import type { WorkspaceModule } from '../../shell/contract'
import { organisationKeys, quickOrganisation } from './api'
import {
  OrganisationFact,
  OrganisationListMark,
  OrganisationsCount,
} from './components/OrganisationFacts'
import { OrganisationsSidebar } from './components/OrganisationsSidebar'
import { describeOrganisationChange } from './logic/describeChange'
import { ORGANISATIONS_ID } from './logic/id'
import { narrowingOf } from './logic/overviewHref'
import { Organisation, OrganisationEdit, OrganisationNew } from './pages/Organisation'
const OrganisationsOverview = lazyPage(() =>
  import('./pages/OrganisationsOverview').then((m) => m.OrganisationsOverview),
)

// For other modules: a message names organisations among those it was with.
export { OrganisationMark } from './components/OrganisationMark'
export { useOrganisations } from './hooks/useOrganisations'

const PAGE = topPage('Organisations')
/** One of them, under its kind in the breadcrumbs. */
const THING = thingPage('Organisations', '/organisations')

/**
 * Organisations: the overview, each one's page, and the form that writes one
 * down. Who works where is the people module's; this one reads it from the server's answer.
 */
export const organisationModule: WorkspaceModule = {
  id: ORGANISATIONS_ID,
  label: 'Organisations',
  kind: {
    label: 'Organisations',
    to: `/${ORGANISATIONS_ID}`,
    back: (params) => `/${ORGANISATIONS_ID}${narrowingOf(params)}`,
    Count: OrganisationsCount,
    List: OrganisationsSidebar,
    chord: 'organisations',
    order: 25,
  },
  routes: [
    { index: true, element: <OrganisationsOverview />, handle: PAGE },
    // Before `:id`, which would take `new` for an id.
    { path: 'new', element: <OrganisationNew />, handle: { ...PAGE, title: 'New organisation' } },
    { path: ':id', element: <Organisation />, handle: THING },
    {
      path: ':id/edit',
      element: <OrganisationEdit />,
      handle: { ...PAGE, title: 'Edit organisation' },
    },
  ],
  creates: [
    {
      kind: 'organisation',
      key: 'o',
      label: 'Organisation',
      to: `/${ORGANISATIONS_ID}/new`,
      quick: quickOrganisation,
    },
  ],
  chords: [
    {
      id: 'organisations',
      key: 'o',
      label: 'Organisations',
      resolve: () => `/${ORGANISATIONS_ID}`,
      order: 35,
    },
  ],
  relations: [
    {
      type: 'organisation',
      kind: 'Organisation',
      plural: 'Organisations',
      to: (id, params) => `/${ORGANISATIONS_ID}/${id}${params ? narrowingOf(params) : ''}`,
      Mark: OrganisationListMark,
      Fact: OrganisationFact,
      describeChange: describeOrganisationChange,
      Narrow: OrganisationNarrow,
      More: OrganisationPanelMore,
    },
  ],
  // Who works there, what was said with it, and where it stands in projects.
  reads: [
    {
      queryKey: organisationKeys.all,
      of: ['organisation', 'person', 'communication', 'meeting', 'task', 'project'],
    },
  ],
}
