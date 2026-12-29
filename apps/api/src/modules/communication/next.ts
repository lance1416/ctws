import { communicationId, type NextAbout, type ObjectType, type WorkspaceId } from '@ctws/contracts'
import { sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { scoped } from '../../platform/db/scope'
import type { Exchange, NextAt, Whom } from '../../shell/links'
import { waits } from './last'
import { heldIn } from './queries'
import { communications } from './tables'

/**
 * The soonest follow-up about each thing: of the messages threads wait on, the earliest
 * follow-up day among those related to it or, for an organisation, sent to it, wherever they are
 * filed; or those filed under the project asked from and sent to someone who holds a role there
 * now, as "Organisations in touch" counts them. Nobody waits for someone in Bcc. One whose day
 * has passed is still the soonest.
 */
export async function nextFollowUpAbout(
  q: Queryable,
  workspaceId: WorkspaceId,
  about: readonly { type: ObjectType; id: string }[],
  { projectId }: NextAt,
): Promise<Map<string, NextAbout>> {
  const out = new Map<string, NextAbout>()
  const ids = [...new Set(about.map((a) => a.id))]
  if (ids.length === 0) return out
  const wanted = sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const rows = rowsOf(
    await q.execute(sql`
      select distinct on (s.id) s.id::text as "subjectId", c.id::text as "id",
             c.follow_up_on::text as "on"
      from communications c
      join lateral (
        select cp.party_id as id from communication_parties cp
        where cp.communication_id = c.id and cp.party_type = 'organisation'
          and cp.role is distinct from 'bcc'
        union
        select r.organisation_id from communication_parties cp
        join person_roles r on r.person_id = cp.party_id and r.to_month is null
        where cp.communication_id = c.id and cp.party_type = 'person'
          and cp.role is distinct from 'bcc'
          and c.project_id = ${projectId}
        union
        select x.to_id from relations x where x.from_type = 'communication' and x.from_id = c.id
        union
        select x.from_id from relations x where x.to_type = 'communication' and x.to_id = c.id
      ) s on true
      where ${scoped(communications, workspaceId, 'c')}
        and ${waits('c')} and c.follow_up_on is not null
        and s.id in (${wanted})
      order by s.id, c.follow_up_on, c.occurred_at, c.id`),
    z.object({ subjectId: z.string(), id: communicationId, on: z.string() }),
  )
  for (const r of rows) out.set(r.subjectId, { followUp: { id: r.id, on: r.on } })
  return out
}

/**
 * The last message with each of these people or organisations: the latest, sent or received by
 * `now`, that was from, to or copied to them, or is related to them outright. An organisation's is
 * also one with someone who had a role there that month. Bcc does not count.
 */
export async function lastMessageWith(
  q: Queryable,
  workspaceId: WorkspaceId,
  about: readonly string[],
  now: Date,
  whom: Whom,
): Promise<Map<string, Exchange>> {
  const out = new Map<string, Exchange>()
  if (about.length === 0) return out
  const wanted = sql.join(
    about.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  // With whom each message was, and in which months that counts: no month, no bound.
  const throughRoles =
    whom.type === 'organisation'
      ? sql`
        union all
        select r.organisation_id, cp.communication_id, r.from_month, r.to_month
        from person_roles r
        join communication_parties cp on cp.party_type = 'person' and cp.party_id = r.person_id
        where r.workspace_id = ${workspaceId} and r.organisation_id in (${wanted})
          and cp.role is distinct from 'bcc'`
      : sql``
  const during =
    whom.type === 'organisation'
      ? sql`and ${heldIn(
          sql`c.occurred_at`,
          sql`s.from_month::timestamp at time zone ${whom.timezone}`,
          sql`(s.to_month + interval '1 month') at time zone ${whom.timezone}`,
        )}`
      : sql``
  const rows = rowsOf(
    await q.execute(sql`
      select distinct on (s.id) s.id::text as "subjectId", c.direction as kind, c.occurred_at as at,
             c.id::text as "communicationId"
      -- From their side, once: asked message by message, each reads the relations twice.
      from (
        select cp.party_id as id, cp.communication_id,
               null::date as from_month, null::date as to_month
        from communication_parties cp
        where cp.party_type = ${whom.type} and cp.role is distinct from 'bcc'
          and cp.party_id in (${wanted})
        union all
        select x.to_id, x.from_id, null, null from relations x
        where x.workspace_id = ${workspaceId} and x.from_type = 'communication'
          and x.to_type = ${whom.type} and x.to_id in (${wanted})
        union all
        select x.from_id, x.to_id, null, null from relations x
        where x.workspace_id = ${workspaceId} and x.to_type = 'communication'
          and x.from_type = ${whom.type} and x.from_id in (${wanted})
        ${throughRoles}
      ) s
      join communications c on c.id = s.communication_id
      where ${scoped(communications, workspaceId, 'c')}
        and c.occurred_at <= ${now.toISOString()}::timestamptz ${during}
      order by s.id, c.occurred_at desc, c.id desc`),
    z.object({
      subjectId: z.string(),
      kind: z.enum(['sent', 'received']),
      at: z.coerce.date(),
      communicationId,
    }),
  )
  for (const r of rows) {
    out.set(r.subjectId, {
      kind: r.kind,
      at: r.at.toISOString(),
      communicationId: r.communicationId,
    })
  }
  return out
}
