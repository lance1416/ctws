import { fixedModule } from '../../shell/module'
import { unfiled } from '../../shell/projects'
import { meetingConnections } from './connections'
import { meetingLinkable } from './linkable'
import { entriesOf } from './queries'
import { meetingRestorable } from './restorable'
import { meetingRoutes } from './routes'
import { meetingSource } from './timeline'
import { meetingWeekCounts } from './weekCounts'

export const meetingsModule = fixedModule({
  id: 'meetings',
  routes: meetingRoutes,
  linkable: meetingLinkable,
  connections: meetingConnections,
  timelineSources: () => [meetingSource],
  weekCounts: meetingWeekCounts,
  hub: { meetings: (q, at, range) => entriesOf(q, at, at.by, range) },
  goesWithProject: unfiled('meetings'),
  restorables: () => [meetingRestorable],
})
export { endSplitSeries } from './repair'
