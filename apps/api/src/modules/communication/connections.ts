import {
  type CommunicationId,
  otherPartyOf,
  partiesNamed,
  PARTY_ROLES,
  type ProjectId,
} from '@ctws/contracts'
import { inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import { rowsOf } from '../../platform/db/raw'
import { scoped, within } from '../../platform/db/scope'
import { anyOf } from '../../platform/db/sql'
import {
  byField,
  byWayOf,
  type ConnectionFieldSource,
  type ConnectionSource,
  named,
} from '../../shell/connections'
import { isLast } from './last'
import { partyNamer } from './names'
import { communicationsOf, heldIn, since, until } from './queries'
import { updateCommunication } from './service'
import { communications } from './tables'
import { isMyTurn, waitingOn } from './threads'

const partyRole = z.enum(PARTY_ROLES).nullable()

const edgeRow = z.object({
  id: z.string(),
  type: z.enum(['project', 'communication', 'person', 'organisation']),
  field: z.enum(['project', 'thread', 'party']),
  partyRole,
})

const throughRow = z.object({
  id: z.string(),
  via: z.string(),
  title: z.string(),
  partyRole,
  past: z.boolean(),
})

const inProject: ConnectionFieldSource = {
  field: 'project',
  holder: 'communication',
  values: ['project'],
  one: true,
  connects: true,
  held: async (q, workspaceId, ids) =>
    (
      await q
        .select({ holder: communications.id, value: communications.projectId })
        .from(communications)
        .where(
          within(
            scoped(communications, workspaceId),
            inArray(communications.id, [...ids] as CommunicationId[]),
          ),
        )
    ).flatMap(({ holder, value }) => (value ? [{ holder, value }] : [])),
  put: async (tx, { registry, ctx, timezone }, holder, value) => {
    const patch = { projectId: value.id as ProjectId }
    await updateCommunication(registry, tx, ctx, timezone, holder as CommunicationId, patch)
  },
  take: async (tx, { registry, ctx, timezone }, holder) => {
    const patch = { projectId: null }
    await updateCommunication(registry, tx, ctx, timezone, holder as CommunicationId, patch)
    return {}
  },
}

export const communicationConnections: ConnectionSource = {
  async edges(q, workspaceId, { type, ids }, { timezone }) {
    const own = anyOf(ids)
    const live = scoped(communications, workspaceId, 'c')
    if (type === 'project') {
      const rows = await q.execute(sql`
        select c.id::text as id, 'communication' as type, 'project' as field, null as "partyRole"
        from communications c where ${live} and c.project_id = ${own}`)
      return rowsOf(rows, edgeRow).map((r) => ({ ...r, reason: byField(r.field) }))
    }
    if (type !== 'communication' && type !== 'person' && type !== 'organisation') return []
    const fields = await q.execute(
      type === 'communication'
        ? sql`
            select c.project_id::text as id, 'project' as type, 'project' as field,
              null as "partyRole"
            from communications c where ${live} and c.id = ${own} and c.project_id is not null
            union all
            select o.id::text, 'communication', 'thread', null
            from communications c join communications o on o.thread_id = c.thread_id
            where ${live} and c.id = ${own}
            union all
            select p.party_id::text, p.party_type, 'party', p.role
            from communications c join communication_parties p on p.communication_id = c.id
            where ${live} and c.id = ${own} and p.party_id is not null`
        : sql`
            select c.id::text as id, 'communication' as type, 'party' as field,
              p.role as "partyRole"
            from communication_parties p join communications c on c.id = p.communication_id
            where ${live} and p.party_type = ${type} and p.party_id = ${own}`,
    )
    const byName = rowsOf(fields, edgeRow).map((r) => ({
      type: r.type,
      id: r.id,
      reason: byField(r.field, { partyRole: r.partyRole }),
    }))
    if (type === 'person') return byName
    // Through whoever on it worked there when it was sent.
    const through = await q.execute(sql`
      select ${type === 'organisation' ? sql`c.id` : sql`r.organisation_id`}::text as id,
        h.id::text as via, h.name as title, p.role as "partyRole",
        bool_and(r.to_month is not null) as past
      from person_roles r
      join people h on h.id = r.person_id and h.deleted_at is null
      join communication_parties p on p.party_type = 'person' and p.party_id = h.id
      join communications c on c.id = p.communication_id
      where ${live} and r.workspace_id = ${workspaceId}
        and ${type === 'organisation' ? sql`r.organisation_id` : sql`c.id`} = ${own}
        and ${heldIn(sql`c.occurred_at`, since(timezone), until(timezone))}
      group by 1, h.id, h.name, p.role
      order by h.name, h.id`)
    return [
      ...byName,
      ...rowsOf(through, throughRow).map((r) => ({
        type: type === 'organisation' ? ('communication' as const) : ('organisation' as const),
        id: r.id,
        reason: byWayOf(
          { type: 'person', id: r.via, title: r.title },
          { partyRole: r.partyRole, past: r.past },
        ),
      })),
    ]
  },

  order: async (q, workspaceId, ids) =>
    rowsOf(
      await q.execute(sql`
        select c.id::text as id from communications c
        where ${scoped(communications, workspaceId, 'c')} and c.id = ${anyOf(ids)}
        order by c.occurred_at desc, c.id desc`),
      z.object({ id: z.string() }),
    ).map((r) => r.id),

  async rows(registry, q, workspaceId, ids, { now, timezone }) {
    const [things, messages, lasts] = await Promise.all([
      named(registry, q, workspaceId, 'communication', ids),
      communicationsOf(q, workspaceId, ids),
      q.execute(sql`
        select c.id::text as id from communications c
        where ${scoped(communications, workspaceId, 'c')} and c.id = ${anyOf(ids)}
          and ${isLast('c')}`),
    ])
    const name = await partyNamer(registry, q, workspaceId, messages)
    const byId = new Map(messages.map((m) => [String(m.id), m]))
    const last = new Set(rowsOf(lasts, z.object({ id: z.string() })).map((r) => r.id))
    return things.flatMap((t) => {
      const m = byId.get(t.id)
      if (!m) return []
      const days = waitingOn(m, now, timezone)
      const { turn, on } = m.said
      const all = name(m.parties)
      const other = otherPartyOf(m.direction, all)
      return [
        {
          ...t,
          projectId: m.projectName === null ? null : m.projectId,
          projectName: m.projectName,
          threadId: m.threadId,
          party: other.party && { name: other.party.name, more: other.more + other.moreCc },
          parties: partiesNamed(m.direction, all).map((p) => ({
            id: p.type === 'address' ? null : p.id,
            name: p.name,
          })),
          yourTurn: last.has(t.id) && isMyTurn(m, days.waitingDays),
          awaiting:
            turn === 'them' || turn === 'me'
              ? { turn, followUpOn: on, daysToFollowUp: days.daysToFollowUp }
              : null,
        },
      ]
    })
  },
  fields: [inProject],
}
