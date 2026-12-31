import type { ModuleDefinition } from '../../shell/module'
import { unfiled } from '../../shell/projects'
import { readingConfig } from './config'
import { readingConnections } from './connections'
import { readingLinkable } from './linkable'
import { readingRestorable } from './restorable'
import { readingRoutes } from './routes'
import { unfurl, type Unfurl } from './unfurl/unfurl'
import { readingWeekCounts } from './weekCounts'

/** Reading's one outside part is the fetch that reads a pasted link's own title. */
export const readingModule: ModuleDefinition<{ unfurl: Unfurl }> = {
  build: (env, deps) => ({
    id: 'reading',
    routes: readingRoutes({
      unfurl: deps.unfurl ?? unfurl,
      enabled: readingConfig(env).unfurl,
    }),
    linkable: readingLinkable,
    connections: readingConnections,
    weekCounts: readingWeekCounts,
    restorables: () => [readingRestorable],
    goesWithProject: unfiled('reading_items'),
  }),
}
