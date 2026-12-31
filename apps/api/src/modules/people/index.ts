import { sql } from 'drizzle-orm'
import { fixedModule } from '../../shell/module'
import { personConnections } from './connections'
import { personLinkable } from './linkable'
import { personRestorable } from './restorable'
import { personRoutes } from './routes'
import { peopleWeekCounts } from './weekCounts'

export const peopleModule = fixedModule({
  id: 'people',
  routes: personRoutes,
  linkable: personLinkable,
  connections: personConnections,
  weekCounts: peopleWeekCounts,
  goesWithProject: {
    rows: (id) => [{ table: 'person_projects', where: sql`t.project_id = ${id}` }],
  },
  restorables: () => [personRestorable],
})

export { assertPeopleVisible } from './queries'
export { personKeys } from './tables'
