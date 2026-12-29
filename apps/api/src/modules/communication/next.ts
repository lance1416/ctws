import {
  communicationId,
  type CommunicationThreadId,
  communicationThreadId,
  type NextAbout,
  type ObjectType,
  type WorkspaceId,
} from '@ctws/contracts'
import { inArray, sql } from 'drizzle-orm'
import { z } from 'zod'
import type { Queryable } from '../../platform/db/client'
import { rowsOf } from '../../platform/db/raw'
import { scoped, within } from '../../platform/db/scope'
import type { Exchange, NextAt } from '../../shell/links'
import { dueOn, isLast, owed, saidBy } from './last'
import { communications } from './tables'
import { isMyTurn, waitingOn } from './threads'

/**
 * The soonest day about each thing to follow up, answer or call back: of the last messages of
 * threads, the earliest such day among those related to it or, for an organisation, sent to it, wherever they are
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
             ${dueOn('c')}::text as "on",
             case when c.awaiting_reply then 'them' else c.turn end as turn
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
        and ${owed('c')} and ${dueOn('c')} is not null
        and s.id in (${wanted})
      order by s.id, ${dueOn('c')}, c.occurred_at, c.id`),
    z.object({
      subjectId: z.string(),
      id: communicationId,
      on: z.string(),
      turn: z.enum(['them', 'me']),
    }),
  )
  for (const r of rows) out.set(r.subjectId, { followUp: { id: r.id, on: r.on, turn: r.turn } })
  return out
}

/**
 * The last message with each of these people: the latest, sent or received by `now`, that
 * was from, to or copied to them, or is related to them outright. Bcc does not count.
 */
export async function lastMessageWith(
  q: Queryable,
  workspaceId: WorkspaceId,
  people: readonly string[],
  now: Date,
): Promise<Map<string, Exchange>> {
  const out = new Map<string, Exchange>()
  if (people.length === 0) return out
  const wanted = sql.join(
    people.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
  const rows = rowsOf(
    await q.execute(sql`
      select distinct on (s.id) s.id::text as "personId", c.direction as kind, c.occurred_at as at,
             c.id::text as id, c.thread_id::text as "threadId"
      -- From the people's side, once: asked message by message, each reads the relations twice.
      from (
        select cp.party_id as id, cp.communication_id from communication_parties cp
        where cp.party_type = 'person' and cp.role is distinct from 'bcc'
          and cp.party_id in (${wanted})
        union all
        select x.to_id, x.from_id from relations x
        where x.workspace_id = ${workspaceId} and x.from_type = 'communication'
          and x.to_type = 'person' and x.to_id in (${wanted})
        union all
        select x.from_id, x.to_id from relations x
        where x.workspace_id = ${workspaceId} and x.to_type = 'communication'
          and x.from_type = 'person' and x.from_id in (${wanted})
      ) s
      join communications c on c.id = s.communication_id
      where ${scoped(communications, workspaceId, 'c')}
        and c.occurred_at <= ${now.toISOString()}::timestamptz
      order by s.id, c.occurred_at desc, c.id desc`),
    z.object({
      personId: z.string(),
      kind: z.enum(['sent', 'received']),
      at: z.coerce.date(),
      id: communicationId,
      threadId: communicationThreadId,
    }),
  )
  for (const { personId, kind, at, ...message } of rows) {
    out.set(personId, { kind, at: at.toISOString(), of: { type: 'communication', ...message } })
  }
  return out
}

/** Whose turn it is today in each of these threads, by its last message. */
export async function turnsIn(
  q: Queryable,
  workspaceId: WorkspaceId,
  threads: readonly CommunicationThreadId[],
  at: { now: Date; timezone: string },
): Promise<Map<string, 'them' | 'me'>> {
  const out = new Map<string, 'them' | 'me'>()
  if (threads.length === 0) return out
  const rows = await q
    .select()
    .from(communications)
    .where(
      within(
        scoped(communications, workspaceId),
        inArray(communications.threadId, [...threads]),
        isLast('communications'),
      ),
    )
  for (const r of rows) {
    const last = { ...r, said: saidBy(r) }
    if (last.said.turn === 'them') out.set(r.threadId, 'them')
    else if (isMyTurn(last, waitingOn(last, at.now, at.timezone).waitingDays)) {
      out.set(r.threadId, 'me')
    }
  }
  return out
}
