import { eventLog } from '../../shell/events'
import { textSourceOf } from '../../shell/unlinked'
import type { TimelineEntry } from '@ctws/contracts'
import type { Subject, TimelineSource } from '../../shell/events'
import type { LinkRegistry } from '../../shell/links'
import { fixedModule } from '../../shell/module'
import { unfiled } from '../../shell/projects'
import { communicationConnections } from './connections'
import { communicationLinkable } from './linkable'
import { partyNamer } from './names'
import { communicationIdsWith, communicationsWith } from './queries'
import { communicationRestorable } from './restorable'
import { communicationRoutes } from './routes'
import { communications } from './tables'
import { communicationWeekCounts } from './weekCounts'

const partyOf = ({ type, id }: Subject) =>
  type === 'person' || type === 'organisation' || type === 'project' ? { type, id } : null

/**
 * A message on another thing's timeline: what was said with it, or about its
 * project; with whom, by name, what was attached, and when it was answered.
 */
const messages = (registry: LinkRegistry): TimelineSource => ({
  kind: 'message',
  things: (workspaceId, subject, timezone) => {
    const party = partyOf(subject)
    return (
      party && { type: 'communication', ids: communicationIdsWith(workspaceId, party, timezone) }
    )
  },
  read: async (q, workspaceId, subject, span) => {
    const party = partyOf(subject)
    if (!party) return []
    const rows = await communicationsWith(q, workspaceId, party, span)
    const name = await partyNamer(registry, q, { workspaceId, zone: span.timezone }, rows)
    return rows.map((r): TimelineEntry => ({
      kind: 'message',
      at: r.occurredAt.toISOString(),
      message: {
        id: r.id,
        direction: r.direction,
        channel: r.channel,
        subject: r.subject,
        excerpt: r.body ? r.body.slice(0, 200) : null,
        parties: name(r.parties),
        attachments: r.attachments,
        threadId: r.threadId,
        answeredAt: r.answeredAt?.toISOString() ?? null,
      },
    }))
  },
})

export const communicationModule = fixedModule({
  id: 'communication',
  routes: communicationRoutes,
  linkable: communicationLinkable,
  connections: communicationConnections,
  timelineSources: (registry) => [messages(registry)],
  weekCounts: communicationWeekCounts,
  goesWithProject: unfiled('communications'),
  restorables: (registry) => [communicationRestorable(registry)],
  texts: textSourceOf({
    type: 'communication',
    table: communications,
    id: communications.id,
    workspace: communications.workspaceId,
    text: communications.body,
    created: communications.createdAt,
    field: 'body',
    updated: communications.updatedAt,
    log: (tx, ctx, id, was, next) =>
      eventLog(tx, ctx).append({ type: 'communication', id }, 'field_changed', {
        field: 'body',
        from: was,
        to: next,
      }),
  }),
})
