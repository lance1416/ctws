import { fixedModule } from '../../shell/module'
import { unfiled } from '../../shell/projects'
import { meetingConnections } from './connections'
import { meetingLinkable } from './linkable'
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
  goesWithProject: unfiled('meetings'),
})
export { endSplitSeries } from './repair'
