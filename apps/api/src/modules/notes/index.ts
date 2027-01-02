import { eventLog } from '../../shell/events'
import { textSourceOf } from '../../shell/unlinked'
import { notes } from './tables'
import type { TimelineEntry } from '@ctws/contracts'
import type { TimelineSource } from '../../shell/events'
import { fixedModule } from '../../shell/module'
import { noteConnections } from './connections'
import { noteLinkable } from './linkable'
import { notesOn, wordCount } from './queries'
import { folderRestorable } from './folderRestorable'
import { noteRestorable } from './restorable'
import { noteRoutes } from './routes'
import { noteWeekCounts } from './weekCounts'

/** The notes hung on a thing, on its timeline. */
const hung: TimelineSource = {
  kind: 'note',
  read: async (q, workspaceId, subject, span) => {
    const rows = await notesOn(q, workspaceId, subject, span)
    return rows.map((n): TimelineEntry => ({
      kind: 'note',
      // A meeting note is about the day it was held, whenever it was written.
      at: (n.heldAt ?? n.createdAt).toISOString(),
      note: {
        id: n.id,
        title: n.title,
        excerpt: n.body.slice(0, 200),
        words: wordCount(n.body),
        occurrenceId: n.occurrenceId,
      },
    }))
  },
}

export { noteHub } from './weekCounts'

export const notesModule = fixedModule({
  id: 'notes',
  routes: noteRoutes,
  linkable: noteLinkable,
  connections: noteConnections,
  timelineSources: () => [hung],
  weekCounts: noteWeekCounts,
  restorables: (registry) => [noteRestorable(registry), folderRestorable],
  texts: textSourceOf({
    type: 'note',
    table: notes,
    id: notes.id,
    workspace: notes.workspaceId,
    text: notes.body,
    created: notes.createdAt,
    field: 'body',
    updated: notes.updatedAt,
    changedBy: { id: notes.changedById, at: notes.changedByAt },
    log: (tx, ctx, id) => eventLog(tx, ctx).append({ type: 'note', id }, 'edited', {}),
  }),
})
